import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REVIEW_LIMITS } from "./review-limits.ts";
import { normalizeRepositoryRelativePath } from "./review-path.ts";
import type { ReviewSource } from "./types.ts";

/** Reject unknown fields rather than silently dropping constraints from a profile. */
function strictObject(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label} must be an object.`);
  for (const key of Object.keys(value))
    if (!keys.includes(key)) throw new Error(`Unsupported ${label} field: ${key}.`);
  return value as Record<string, unknown>;
}

/** Validate the same reference grammar for profiles and caller-supplied sources. */
export function parseSources(value: unknown): ReviewSource[] {
  if (!Array.isArray(value) || !value.length) throw new Error("sources must be a non-empty array.");
  return value.map((item, index) => {
    const { path, section } = strictObject(item, ["path", "section"], `sources[${index}]`);
    if (
      typeof path !== "string" ||
      !path.trim() ||
      path.length > REVIEW_LIMITS.criteriaPathCharacters
    )
      throw new Error(`Invalid sources[${index}].path.`);
    if (
      section !== undefined &&
      (!Array.isArray(section) ||
        !section.length ||
        section.some((h) => typeof h !== "string" || !h.trim()))
    )
      throw new Error(`${path}: section must be a non-empty path of heading names.`);
    return {
      path: normalizeRepositoryRelativePath(path),
      ...(section ? { section: [...section] } : {}),
    };
  });
}

/** Only regular UTF-8 files inside the workspace; never follow even intermediate links. */
export function readCriteriaFile(root: string, path: string): string {
  let absolute = root;
  const parts = normalizeRepositoryRelativePath(path).split("/");
  for (const [index, part] of parts.entries()) {
    if (/^\.git$/i.test(part) || part.includes(":"))
      throw new Error(`Forbidden review source: ${path}`);
    absolute = join(absolute, part);
    const stat = lstatSync(absolute, { throwIfNoEntry: false });
    if (!stat) throw new Error(`Missing review file: ${path}`);
    if (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())
      throw new Error(`Expected regular files and directories without symlinks: ${path}`);
    if (stat.size > REVIEW_LIMITS.criteriaFileBytes)
      throw new Error(`Review file exceeds 4 MB: ${path}`);
  }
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
  };
}
