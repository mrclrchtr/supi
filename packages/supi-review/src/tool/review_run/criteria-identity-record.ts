import type {
  ReviewCriteriaIdentity,
  ReviewIssueIdentity,
  ReviewProfileIdentity,
  ReviewProfileOrigin,
} from "../../criteria-types.ts";
import { parseGitHubIssue } from "../../review-profile.ts";
import { isRecord } from "./submission-fields.ts";

const INVALID = "Saved Review checkpoint criteria identity is invalid." as const;

type Validated<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };
const valid = <T>(value: T): Validated<T> => ({ ok: true, value });
const invalid = { ok: false } as const;

function validString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function validSha256(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
}

function validProfileOrigin(value: unknown): value is ReviewProfileOrigin {
  return value === "package" || value === "project";
}

function validManifest(value: unknown): Validated<ReviewProfileIdentity["manifest"]> {
  if (value === undefined) return valid(undefined);
  if (!isRecord(value) || !validString(value.path) || !validSha256(value.sha256)) return invalid;
  return valid({ path: value.path, sha256: value.sha256 });
}

function validProfile(value: unknown): Validated<ReviewProfileIdentity | undefined> {
  if (value === undefined) return valid(undefined);
  if (!isRecord(value) || !validString(value.id) || !validProfileOrigin(value.origin))
    return invalid;
  const manifest = validManifest(value.manifest);
  if (!manifest.ok) return invalid;
  return valid({
    id: value.id,
    origin: value.origin,
    ...(manifest.value ? { manifest: manifest.value } : {}),
  });
}

function validPackaged(
  value: unknown,
): Validated<ReviewCriteriaIdentity["packaged"][number][] | undefined> {
  if (!Array.isArray(value)) return invalid;
  const packaged: ReviewCriteriaIdentity["packaged"][number][] = [];
  for (const item of value) {
    if (!isRecord(item) || !validString(item.path) || !validSha256(item.sha256)) return invalid;
    packaged.push({ path: item.path, sha256: item.sha256 });
  }
  return valid(packaged);
}

function validSelections(value: unknown): (string[] | null)[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const selections: (string[] | null)[] = [];
  for (const selection of value) {
    if (selection === null) {
      selections.push(null);
      continue;
    }
    if (!Array.isArray(selection) || selection.length === 0) return undefined;
    const headingPath: string[] = [];
    for (const heading of selection) {
      if (!validString(heading)) return undefined;
      headingPath.push(heading);
    }
    selections.push(headingPath);
  }
  return selections;
}

function validFiles(
  value: unknown,
): Validated<ReviewCriteriaIdentity["files"][number][] | undefined> {
  if (!Array.isArray(value)) return invalid;
  const files: ReviewCriteriaIdentity["files"][number][] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !validString(item.path) ||
      !validSha256(item.sha256) ||
      !validSha256(item.excerptSha256)
    ) {
      return invalid;
    }
    const selections = validSelections(item.selections);
    if (!selections) return invalid;
    files.push({
      path: item.path,
      selections,
      sha256: item.sha256,
      excerptSha256: item.excerptSha256,
    });
  }
  return valid(files);
}

function validIssueSources(value: unknown): Validated<ReviewCriteriaIdentity["issueSources"]> {
  if (value === undefined) return valid(undefined);
  if (!Array.isArray(value)) return invalid;
  const issues: ReviewIssueIdentity[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (
      !isRecord(item) ||
      !validString(item.githubIssue) ||
      seen.has(item.githubIssue) ||
      !validString(item.fetchedAt) ||
      !Number.isFinite(Date.parse(item.fetchedAt)) ||
      new Date(item.fetchedAt).toISOString() !== item.fetchedAt ||
      !validSha256(item.sha256) ||
      !validSha256(item.excerptSha256)
    ) {
      return invalid;
    }
    try {
      if (parseGitHubIssue(item.githubIssue) !== item.githubIssue) return invalid;
    } catch {
      return invalid;
    }
    const url = `https://github.com/${item.githubIssue.replace("#", "/issues/")}`;
    const selections = validSelections(item.selections);
    if (item.url !== url || !selections) return invalid;
    seen.add(item.githubIssue);
    issues.push({
      githubIssue: item.githubIssue,
      url,
      fetchedAt: item.fetchedAt,
      sha256: item.sha256,
      excerptSha256: item.excerptSha256,
      selections,
    });
  }
  return valid(issues);
}

function validInstructionFile(
  value: unknown,
): Validated<{ path: string; sha256: string; lines: number } | undefined> {
  if (
    !isRecord(value) ||
    !validString(value.path) ||
    !validSha256(value.sha256) ||
    typeof value.lines !== "number" ||
    !Number.isSafeInteger(value.lines) ||
    value.lines < 0
  ) {
    return invalid;
  }
  return valid({ path: value.path, sha256: value.sha256, lines: value.lines });
}

function validIndexed(
  value: unknown,
): Validated<ReviewCriteriaIdentity["instructionFiles"]["indexed"][number][] | undefined> {
  if (!Array.isArray(value)) return invalid;
  const indexed: ReviewCriteriaIdentity["instructionFiles"]["indexed"][number][] = [];
  for (const item of value) {
    const file = validInstructionFile(item);
    if (!file.ok || !file.value) return invalid;
    indexed.push(file.value);
  }
  return valid(indexed);
}

function validDeleted(value: unknown): Validated<string[] | undefined> {
  if (!Array.isArray(value)) return invalid;
  const deleted: string[] = [];
  for (const item of value) {
    if (!validString(item)) return invalid;
    deleted.push(item);
  }
  return valid(deleted);
}

function validInstructions(value: unknown): Validated<ReviewCriteriaIdentity["instructionFiles"]> {
  if (!isRecord(value)) return invalid;
  const root = value.root === undefined ? valid(undefined) : validInstructionFile(value.root);
  if (!root.ok) return invalid;
  const indexed = validIndexed(value.indexed);
  if (!indexed.ok) return invalid;
  const deleted = validDeleted(value.deleted);
  if (!deleted.ok) return invalid;
  return valid({
    ...(root.value ? { root: root.value } : {}),
    indexed: indexed.value ?? [],
    deleted: deleted.value ?? [],
  });
}

/** Validate structural invariants of one durable Review Criteria identity stored in a checkpoint. */
export function validateStoredCriteriaIdentity(
  value: unknown,
): { identity: ReviewCriteriaIdentity } | { error: string } {
  if (!isRecord(value)) return { error: INVALID };
  const profile = validProfile(value.profile);
  if (!profile.ok) return { error: INVALID };
  const packaged = validPackaged(value.packaged);
  if (!packaged.ok) return { error: INVALID };
  const files = validFiles(value.files);
  if (!files.ok) return { error: INVALID };
  const issueSources = validIssueSources(value.issueSources);
  if (!issueSources.ok) return { error: INVALID };
  const instructionFiles = validInstructions(value.instructionFiles);
  if (!instructionFiles.ok) return { error: INVALID };
  return {
    identity: {
      ...(profile.value ? { profile: profile.value } : {}),
      packaged: packaged.value ?? [],
      files: files.value ?? [],
      ...(issueSources.value ? { issueSources: issueSources.value } : {}),
      instructionFiles: instructionFiles.value,
    },
  };
}
