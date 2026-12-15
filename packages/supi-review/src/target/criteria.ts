import { resolveInstructionFileNames } from "@mrclrchtr/supi-code-intelligence/instruction-files";
import type { SupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { Lexer } from "marked";
import { packageProfiles, readPackageInstructions } from "../package-profiles.ts";
import { REVIEW_LIMITS } from "../review-limits.ts";
import { readFrozenCriteriaFile, readProfile } from "../review-profile.ts";
import type {
  ReviewInput,
  ReviewScope,
  ReviewSnapshot,
  ReviewSource,
  ReviewTask,
} from "../types.ts";
import { sha256 } from "./hash.ts";
import { type EmbeddedInstructionFile, selectReviewInstructionFiles } from "./instruction-files.ts";

/** The resolved heading path can be longer than the caller's unique suffix. */
interface CriteriaExcerpt {
  headingPath: string[];
  text: string;
}

/** Private packet material; never attach rule text to caller-facing review inputs. */
export interface TaskCriteria {
  packaged: { path: string; text: string }[];
  files: {
    path: string;
    selections: (string[] | null)[];
    hash: string;
    excerpts: CriteriaExcerpt[];
  }[];
  changed: string[];
}

interface Heading {
  depth: number;
  path: string[];
  start: number;
  end: number;
}

/** Index only top-level Markdown headings. A section includes all descendants. */
function indexHeadings(text: string) {
  const stack: Heading[] = [];
  const index: Heading[] = [];
  let offset = 0;
  for (const token of Lexer.lex(text)) {
    // Marked consumes duplicate link definitions without emitting a token.
    offset = text.indexOf(token.raw, offset);
    if (offset < 0) throw new Error("Cannot locate parsed Markdown in the original document.");
    if (token.type === "heading") {
      while (stack.length && stack[stack.length - 1].depth >= token.depth) {
        const previous = stack.pop();
        if (previous) previous.end = offset;
      }
      const heading = {
        depth: token.depth,
        path: [...stack.map((item) => item.path.at(-1) ?? ""), token.text.trim()],
        start: offset,
        end: text.length,
      };
      stack.push(heading);
      index.push(heading);
    }
    offset += token.raw.length;
  }
  return index;
}

/** Show copyable section selectors without flooding the caller with repository text. */
function matchingPaths(hits: Heading[]): string {
  const paths: string[] = [];
  for (const hit of hits.slice(0, 10)) {
    const selector = JSON.stringify(hit.path);
    if (selector.length <= 512) paths.push(selector);
  }
  const omitted = hits.length - paths.length;
  if (omitted) paths.push(`(${omitted} matches omitted)`);
  return `Matching heading paths: ${paths.join("; ")}. Choose a unique path or select the whole file.`;
}

function selectSectionExcerpts(path: string, text: string, selections: (string[] | null)[]) {
  const index = selections.some(Boolean) ? indexHeadings(text) : [];
  const ranges = selections
    .map((section) => {
      if (!section) return { start: 0, end: text.length, path: [] };
      const hits = index.filter(
        (h) =>
          section.length <= h.path.length &&
          section.every((name, i) => name === h.path[h.path.length - section.length + i]),
      );
      if (!hits.length)
        throw new Error(
          `${path}: missing section ${JSON.stringify(section)}. Specify a unique heading path.`,
        );
      if (hits.length > 1)
        throw new Error(
          `${path}: ambiguous section ${JSON.stringify(section)}. ${matchingPaths(hits)}`,
        );
      return hits[0];
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const excerpts: CriteriaExcerpt[] = [];
  let end = -1;
  for (const range of ranges) {
    if (range.end <= end) continue;
    excerpts.push({
      headingPath: range.path,
      text: text.slice(range.start, range.end),
    });
    end = range.end;
  }
  return excerpts;
}

interface CriteriaContext {
  projectProfileIds?: readonly string[];
  root: string;
  trust: SupiProjectTrust;
  embedded?: EmbeddedInstructionFile;
  changes: Set<string>;
}

function selectionFor(task: ReviewTask, { root, trust, projectProfileIds }: CriteriaContext) {
  const paths = new Map<string, (string[] | null)[]>();
  const selected = new Set<string>();
  function add({ path, section }: ReviewSource) {
    const list = paths.get(path) ?? [];
    list.push(section ?? null);
    paths.set(path, list);
  }
  const builtin = packageProfiles.find(({ id }) => id === task.profile);
  const project = !builtin || projectProfileIds?.includes(builtin.id);
  if (builtin && task.mode === "state" && !project)
    throw new Error("Built-in Review Profiles require change mode.");
  let method = task.mode === "change" ? builtin : undefined;
  if (task.profile && project) {
    if (!trust.trusted) throw new Error("Review Profiles require a trusted project. Check /trust.");
    const profile = readProfile(root, task.profile);
    const directory = `.pi/supi/reviews/${task.profile}`;
    selected.add(`${directory}/profile.json`);
    if (profile.instructions) {
      method = undefined;
      add({ path: `${directory}/${profile.instructions}` });
    }
    for (const source of profile.sources) add(source);
  }
  for (const source of task.sources ?? []) add(source);
  const packaged = method ? readPackageInstructions(method) : [];
  return { paths, selected, packaged };
}

function resolveTask(task: ReviewTask, context: CriteriaContext): TaskCriteria {
  const { root, embedded, changes } = context;
  const { paths, selected, packaged } = selectionFor(task, context);
  const files: TaskCriteria["files"] = [];
  let bytes = packaged.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0);
  if (bytes > REVIEW_LIMITS.criteriaBytes)
    throw new Error("Packaged criteria exceed the size limit.");
  for (const [path, selections] of paths) {
    const { content, dependencies } = readFrozenCriteriaFile(root, path);
    for (const dependency of dependencies) selected.add(dependency);
    if (!content.trim()) throw new Error(`Empty review file: ${path}`);
    const excerpts = selectSectionExcerpts(path, content.replace(/\r\n?/g, "\n"), selections);
    if (embedded?.path === path && embedded.content === content) excerpts.length = 0;
    for (const excerpt of excerpts)
      bytes +=
        Buffer.byteLength(excerpt.text) +
        excerpt.headingPath.reduce((sum, heading) => sum + Buffer.byteLength(heading), 0);
    if (bytes > REVIEW_LIMITS.criteriaBytes)
      throw new Error(
        `Criteria through ${path} require ${bytes} bytes (limit ${REVIEW_LIMITS.criteriaBytes}). Select smaller sections.`,
      );
    files.push({ path, selections, hash: sha256(content), excerpts });
  }
  return {
    files,
    packaged,
    changed: task.mode === "change" ? [...selected].filter((path) => changes.has(path)) : [],
  };
}

/** Freeze every selection before bootstrap and fan-out, failing the batch on the first invalid task. */
export async function resolveReviewCriteria(input: {
  root: string;
  cwd: string;
  review: ReviewInput;
  scope: ReviewScope;
  trust: SupiProjectTrust;
  snapshot: ReviewSnapshot;
  projectProfileIds?: readonly string[];
}) {
  const selection = await selectReviewInstructionFiles({
    workspaceCwd: input.root,
    snapshot: input.snapshot,
    review: input.review,
    scope: input.scope,
    fileNames: resolveInstructionFileNames(input.cwd, input.trust),
  }).catch((cause: unknown) => {
    throw new Error(
      `Could not read the repository instruction files: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  });
  if (selection.kind !== "selected") throw new Error(selection.reason);
  const { instructionFiles } = selection;
  const criteria = new Map<string, TaskCriteria>();
  const context = {
    root: input.root,
    trust: input.trust,
    projectProfileIds: input.projectProfileIds,
    embedded: instructionFiles.root,
    changes: new Set(input.snapshot.changes.map((change) => change.path)),
  };
  for (const task of input.review.tasks) {
    if (!task.profile && !task.sources) continue;
    try {
      criteria.set(task.id, resolveTask(task, context));
    } catch (error) {
      throw new Error(
        `Task ${task.id}${task.profile ? ` (profile ${task.profile})` : ""}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
  return { criteria, instructionFiles };
}
