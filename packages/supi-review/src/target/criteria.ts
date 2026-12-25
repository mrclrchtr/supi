import { resolveInstructionFileNames } from "@mrclrchtr/supi-code-intelligence/instruction-files";
import { loadAutomaticExclusionPatterns, type SupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { Lexer } from "marked";
import type { ReviewIssueIdentity, ReviewProfileIdentity } from "../criteria-types.ts";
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
import { type FrozenIssue, freezeIssues } from "./github-issue.ts";
import { excerptSha256, sha256 } from "./hash.ts";
import { type EmbeddedInstructionFile, selectReviewInstructionFiles } from "./instruction-files.ts";

/** The resolved heading path can be longer than the caller's unique suffix. */
interface CriteriaExcerpt {
  headingPath: string[];
  text: string;
}

/** Private packet material; never attach rule text to caller-facing review inputs. */
export interface TaskCriteria {
  /** Selected profile identity, including whether a project override resolved it. */
  profile?: ReviewProfileIdentity;
  packaged: { path: string; text: string }[];
  files: {
    path: string;
    selections: (string[] | null)[];
    hash: string;
    excerpts: CriteriaExcerpt[];
  }[];
  /** External criteria are never repository paths or Target Evidence. */
  issues?: { identity: ReviewIssueIdentity; excerpts: CriteriaExcerpt[] }[];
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

const maxPaths = 10;
const maxPathLength = 512;

function formatPath(path: string[]): string | undefined {
  if (path.some((name) => name.length > maxPathLength)) return undefined;
  const selector = JSON.stringify(path);
  return selector.length <= maxPathLength ? selector : undefined;
}

/** A full path can also match the suffix of a deeper heading. Count both before suggesting it. */
function suggestedPaths(index: Heading[], section: string[]): string {
  const hint = "Omit section to select the entire source.";
  if (!index.length) return `No Markdown headings found. ${hint}`;
  const counts = new Map<string, number>();
  for (const { path } of index) {
    for (let i = path.length - 1; i >= 0; i--) {
      const suffix = formatPath(path.slice(i));
      if (!suffix) break;
      counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
    }
  }

  const words = (title = "") => title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const requested = new Set(words(section.at(-1)));
  const candidates = [];
  for (const { path } of index) {
    const selector = formatPath(path);
    if (!selector || counts.get(selector) !== 1 || path.includes("")) continue;
    const overlap = words(path.at(-1)).filter((word) => requested.has(word)).length;
    const parent = section.length > 1 && path.at(-2) === section.at(-2);
    candidates.push({ selector, overlap, parent });
  }
  candidates.sort((a, b) => Number(b.parent) - Number(a.parent) || b.overlap - a.overlap);
  const paths = candidates.slice(0, maxPaths).map(({ selector }) => `- ${selector}`);
  if (!paths.length) return `No unique heading paths fit the display limit. ${hint}`;
  const omitted = index.length - paths.length;
  if (omitted) paths.push(`(${omitted} headings omitted)`);
  return ["Available heading paths:", ...paths, hint].join("\n");
}

/** Show copyable section selectors without flooding the caller with repository text. */
function matchingPaths(hits: Heading[]): string {
  const paths: string[] = [];
  for (const hit of hits.slice(0, maxPaths)) {
    const selector = formatPath(hit.path);
    if (selector) paths.push(selector);
  }
  const omitted = hits.length - paths.length;
  if (omitted) paths.push(`(${omitted} matches omitted)`);
  return `Matching heading paths: ${paths.join("; ")}. Choose a unique path or omit section to select the entire source.`;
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
      if (!hits.length) {
        const requested = JSON.stringify(section);
        const label =
          requested.length <= maxPathLength ? requested : `${requested.slice(0, maxPathLength)}…`;
        throw new Error(`${path}: missing section ${label}.\n${suggestedPaths(index, section)}`);
      }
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
  requiredProjectProfileIds?: readonly string[];
  root: string;
  trust: SupiProjectTrust;
  embedded?: EmbeddedInstructionFile;
  changes: Set<string>;
  issues: ReadonlyMap<string, FrozenIssue>;
}

function addSource(paths: Map<string, (string[] | null)[]>, { path, section }: ReviewSource): void {
  const list = paths.get(path) ?? [];
  list.push(section ?? null);
  paths.set(path, list);
}

function requireAdmittedProjectProfile(task: ReviewTask, context: CriteriaContext): void {
  if (!task.profile || !context.requiredProjectProfileIds?.includes(task.profile)) return;
  if (context.projectProfileIds?.includes(task.profile)) return;
  throw new Error(
    `Review Profile ${JSON.stringify(task.profile)} requires its project profile override from the original Review Task, but the current session does not admit it. Start a fresh review instead of substituting packaged defaults.`,
  );
}

function resolveSelectedProfile(options: {
  task: ReviewTask;
  context: CriteriaContext;
  builtin: (typeof packageProfiles)[number] | undefined;
  project: boolean;
  paths: Map<string, (string[] | null)[]>;
  selected: Set<string>;
}): {
  method: (typeof packageProfiles)[number] | undefined;
  manifest?: { path: string; sha256: string };
} {
  const { task, context, builtin, project, paths, selected } = options;
  let method = task.mode === "change" ? builtin : undefined;
  if (!task.profile || !project) return { method };
  if (!context.trust.trusted) {
    throw new Error("Review Profiles require a trusted project. Check /trust.");
  }
  const profile = readProfile(context.root, task.profile);
  const directory = `.pi/supi/reviews/${task.profile}`;
  const manifest = { path: `${directory}/profile.json`, sha256: profile.sha256 };
  selected.add(manifest.path);
  if (profile.instructions) {
    method = undefined;
    addSource(paths, { path: `${directory}/${profile.instructions}` });
  }
  for (const source of profile.sources) addSource(paths, source);
  return { method, manifest };
}

function selectionFor(task: ReviewTask, context: CriteriaContext) {
  const paths = new Map<string, (string[] | null)[]>();
  const selected = new Set<string>();
  requireAdmittedProjectProfile(task, context);
  const builtin = packageProfiles.find(({ id }) => id === task.profile);
  const project = !builtin || Boolean(context.projectProfileIds?.includes(builtin.id));
  if (builtin && task.mode === "state" && !project)
    throw new Error("Built-in Review Profiles require change mode.");
  const resolved = resolveSelectedProfile({ task, context, builtin, project, paths, selected });
  const issues = new Map<string, (string[] | null)[]>();
  for (const source of task.sources ?? []) {
    if ("githubIssue" in source)
      addSource(issues, { path: source.githubIssue, section: source.section });
    else addSource(paths, source);
  }
  const packaged = resolved.method ? readPackageInstructions(resolved.method) : [];
  const profile: ReviewProfileIdentity | undefined = task.profile
    ? {
        id: task.profile,
        origin: project ? "project" : "package",
        ...(resolved.manifest ? { manifest: resolved.manifest } : {}),
      }
    : undefined;
  return { paths, issues, selected, packaged, ...(profile ? { profile } : {}) };
}

function resolveTask(task: ReviewTask, context: CriteriaContext): TaskCriteria {
  const { root, embedded, changes } = context;
  const { paths, issues, selected, packaged, profile } = selectionFor(task, context);
  const files: TaskCriteria["files"] = [];
  let bytes = packaged.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0);
  if (bytes > REVIEW_LIMITS.criteriaBytes)
    throw new Error("Packaged criteria exceed the size limit.");
  function select(
    path: string,
    content: string,
    selections: (string[] | null)[],
    alreadyEmbedded = false,
  ) {
    const excerpts = selectSectionExcerpts(path, content.replace(/\r\n?/g, "\n"), selections);
    if (alreadyEmbedded) return [];
    for (const excerpt of excerpts)
      bytes +=
        Buffer.byteLength(excerpt.text) +
        excerpt.headingPath.reduce((sum, heading) => sum + Buffer.byteLength(heading), 0);
    if (bytes > REVIEW_LIMITS.criteriaBytes)
      throw new Error(
        `Criteria through ${path} require ${bytes} bytes (limit ${REVIEW_LIMITS.criteriaBytes}). Select smaller sections.`,
      );
    return excerpts;
  }
  for (const [path, selections] of paths) {
    const { content, dependencies } = readFrozenCriteriaFile(root, path);
    for (const dependency of dependencies) selected.add(dependency);
    if (!content.trim()) throw new Error(`Empty review file: ${path}`);
    const excerpts = select(
      path,
      content,
      selections,
      embedded?.path === path && embedded.content === content,
    );
    files.push({ path, selections, hash: sha256(content), excerpts });
  }
  const resolvedIssues = Array.from(issues, ([ref, selections]) => {
    const issue = context.issues.get(ref);
    if (!issue) throw new Error(`Missing GitHub issue: ${ref}`);
    const { body, ...source } = issue;
    const excerpts = select(ref, body, selections);
    return {
      identity: { ...source, selections, excerptSha256: excerptSha256(excerpts) },
      excerpts,
    };
  });
  return {
    ...(resolvedIssues.length ? { issues: resolvedIssues } : {}),
    ...(profile ? { profile } : {}),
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
  signal?: AbortSignal;
  projectProfileIds?: readonly string[];
  /** Profiles originally resolved as project overrides that must not fall back to package defaults. */
  requiredProjectProfileIds?: readonly string[];
}) {
  // The caller supplies the patterns; like all Reviewer paths they apply at the Git root,
  // even when Pi was launched in a subdirectory (Review ADR 0003).
  const inspectionConfig = Object.freeze({
    instructionFileNames: Object.freeze(resolveInstructionFileNames(input.cwd, input.trust)),
    exclude: Object.freeze([...loadAutomaticExclusionPatterns(input.cwd, { trust: input.trust })]),
  });
  const selection = await selectReviewInstructionFiles({
    workspaceCwd: input.root,
    snapshot: input.snapshot,
    review: input.review,
    scope: input.scope,
    fileNames: inspectionConfig.instructionFileNames,
  }).catch((cause: unknown) => {
    throw new Error(
      `Could not read the repository instruction files: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  });
  if (selection.kind !== "selected") throw new Error(selection.reason);
  const { instructionFiles } = selection;
  const criteria = new Map<string, TaskCriteria>();
  const context: CriteriaContext = {
    root: input.root,
    trust: input.trust,
    projectProfileIds: input.projectProfileIds,
    requiredProjectProfileIds: input.requiredProjectProfileIds,
    embedded: instructionFiles.root,
    issues: await freezeIssues(input.review, input.signal),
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
  return { criteria, instructionFiles, inspectionConfig };
}
