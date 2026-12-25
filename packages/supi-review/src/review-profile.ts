import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join, sep, win32 } from "node:path";
import { REVIEW_LIMITS } from "./review-limits.ts";
import { normalizeRepositoryRelativePath } from "./review-path.ts";
import { sha256 } from "./target/hash.ts";
import type { GitHubIssueSource, ReviewSource } from "./types.ts";

/** Reject unknown fields rather than silently dropping constraints from a profile. */
function strictObject(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label} must be an object.`);
  for (const key of Object.keys(value))
    if (!keys.includes(key)) throw new Error(`Unsupported ${label} field: ${key}.`);
  return value as Record<string, unknown>;
}

/** GitHub owner/repository and a positive decimal issue number, never a URL. */
export const GITHUB_ISSUE_PATTERN =
  /^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*(?:_[a-zA-Z0-9]{3,8})?\/[a-zA-Z0-9._-]+#[1-9][0-9]*$/;

/** Canonical identity for fetching and comparing a task's GitHub issue references. */
export function parseGitHubIssue(value: unknown, field = "githubIssue"): string {
  if (
    typeof value !== "string" ||
    !GITHUB_ISSUE_PATTERN.test(value) ||
    !Number.isSafeInteger(Number(value.slice(value.indexOf("#") + 1))) ||
    /\/\.{1,2}#/.test(value)
  )
    throw new Error(`Invalid ${field}: expected owner/repo#123.`);
  return value.toLowerCase();
}

/** Profiles admit only repository files; callers may also select current GitHub issues. */
export function parseSources(value: unknown): ReviewSource[];
export function parseSources(value: unknown, origin: "task"): (ReviewSource | GitHubIssueSource)[];
export function parseSources(
  value: unknown,
  origin?: "task",
): (ReviewSource | GitHubIssueSource)[] {
  if (!Array.isArray(value) || !value.length) throw new Error("sources must be a non-empty array.");
  const keys = origin === "task" ? ["path", "githubIssue", "section"] : ["path", "section"];
  return value.map((item, index) => {
    const source = strictObject(item, keys, `sources[${index}]`);
    const { path, section } = source;
    if (
      section !== undefined &&
      (!Array.isArray(section) ||
        !section.length ||
        section.some((h) => typeof h !== "string" || !h.trim()))
    )
      throw new Error(`sources[${index}]: section must be a non-empty path of heading names.`);
    const selection = section ? { section: [...section] } : {};
    if (Object.hasOwn(source, "githubIssue")) {
      if ("path" in source) throw new Error(`sources[${index}]: choose path or githubIssue.`);
      return {
        githubIssue: parseGitHubIssue(source.githubIssue, `sources[${index}].githubIssue`),
        ...selection,
      };
    }
    if (
      typeof path !== "string" ||
      !path.trim() ||
      path.length > REVIEW_LIMITS.criteriaPathCharacters
    )
      throw new Error(`Invalid sources[${index}].path.`);
    return { path: normalizeRepositoryRelativePath(path), ...selection };
  });
}

/** Only regular UTF-8 files inside the workspace; never follow even intermediate links. */
export function readCriteriaFile(root: string, path: string): string {
  return readReviewFile(root, path);
}

/** Only frozen criteria may traverse links. Track each link and the file for change reporting. */
export function readFrozenCriteriaFile(root: string, path: string) {
  const dependencies = new Set<string>();
  const content = readReviewFile(root, path, dependencies);
  return { content, dependencies };
}

function linkParts(absolute: string, path: string, links: number) {
  if (links > 40) throw new Error(`Too many review symlinks: ${path}`);
  const target = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    readlinkSync(absolute, { encoding: "buffer" }),
  );
  if (win32.isAbsolute(target) || (sep === "/" && target.includes("\\")))
    throw new Error(`Invalid review symlink: ${path}`);
  return target.split(/[\\/]/);
}

function reviewEntry(root: string, path: string, resolved: string[], part: string) {
  if (/^\.git$/i.test(part) || part.includes(":"))
    throw new Error(`Forbidden review source: ${path}`);
  const absolute = join(root, ...resolved, part);
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat) throw new Error(`Missing review file: ${path}`);
  if (stat.size > REVIEW_LIMITS.criteriaFileBytes)
    throw new Error(`Review file exceeds 4 MB: ${path}`);
  return { absolute, stat };
}

/** Interpret ".." only after checking every preceding component, including nested links. */
function nextPart(pending: string[], resolved: string[], path: string) {
  while (pending.length) {
    const part = pending.pop();
    if (!part || part === ".") continue;
    if (part !== "..") return part;
    if (!resolved.pop()) throw new Error(`Escaping review symlink: ${path}`);
  }
  throw new Error(`Expected regular review file: ${path}`);
}

function readReviewFile(root: string, path: string, dependencies?: Set<string>): string {
  const resolved: string[] = [];
  const pending = normalizeRepositoryRelativePath(path).split("/").reverse();
  let links = 0;
  for (;;) {
    const part = nextPart(pending, resolved, path);
    const { absolute, stat } = reviewEntry(root, path, resolved, part);
    if (dependencies && stat.isSymbolicLink()) {
      dependencies.add([...resolved, part].join("/"));
      pending.push(...linkParts(absolute, path, ++links).reverse());
      continue;
    }
    if (stat.isSymbolicLink()) throw new Error(`Forbidden review symlink: ${path}`);
    if (pending.length && !stat.isDirectory())
      throw new Error(`Expected review directory: ${path}`);
    resolved.push(part);
    if (!pending.length) {
      if (!stat.isFile()) throw new Error(`Expected regular review file: ${path}`);
      dependencies?.add(resolved.join("/"));
      return readText(absolute, path);
    }
  }
}

function readText(absolute: string, path: string): string {
  const bytes = readFileSync(absolute);
  if (bytes.includes(0)) throw new Error(`Expected UTF-8 text: ${path}`);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (cause) {
    throw new Error(`Expected UTF-8 text: ${path}`, { cause });
  }
}

/** Read the manifest only. Referenced content is validated against the frozen target. */
export function readProfile(root: string, id: string) {
  if (!/^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){0,63}$/.test(id))
    throw new Error(`Invalid Review Profile ID: ${id}`);
  const path = `.pi/supi/reviews/${id}/profile.json`;
  const raw = readCriteriaFile(root, path);
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`Invalid JSON in ${path}`, { cause });
  }
  const { description, instructions, sources } = strictObject(
    value,
    ["description", "instructions", "sources"],
    path,
  );
  if (
    typeof description !== "string" ||
    !description.trim() ||
    description.length > REVIEW_LIMITS.profileDescriptionCharacters
  )
    throw new Error(`${path}: description must contain 1–200 characters.`);
  if (instructions !== undefined && instructions !== "INSTRUCTIONS.md")
    throw new Error(`${path}: instructions must name INSTRUCTIONS.md.`);
  if (!instructions && sources === undefined)
    throw new Error(`${path}: specify instructions or sources.`);
  return {
    description: description.trim(),
    instructions,
    sources: sources === undefined ? [] : parseSources(sources),
    sha256: sha256(raw),
  };
}
