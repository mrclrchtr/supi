import type {
  ReviewCriteriaIdentity,
  ReviewProfileIdentity,
  ReviewProfileOrigin,
} from "../../criteria-types.ts";

const INVALID = "Saved Review checkpoint criteria identity is invalid." as const;

type Validated<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };
const valid = <T>(value: T): Validated<T> => ({ ok: true, value });
const invalid = { ok: false } as const;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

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
  const raw = asRecord(value);
  if (!raw || !validString(raw.path) || !validSha256(raw.sha256)) return invalid;
  return valid({ path: raw.path, sha256: raw.sha256 });
}

function validProfile(value: unknown): Validated<ReviewProfileIdentity | undefined> {
  if (value === undefined) return valid(undefined);
  const raw = asRecord(value);
  if (!raw || !validString(raw.id) || !validProfileOrigin(raw.origin)) return invalid;
  const manifest = validManifest(raw.manifest);
  if (!manifest.ok) return invalid;
  return valid({
    id: raw.id,
    origin: raw.origin,
    ...(manifest.value ? { manifest: manifest.value } : {}),
  });
}

function validPackaged(
  value: unknown,
): Validated<ReviewCriteriaIdentity["packaged"][number][] | undefined> {
  if (!Array.isArray(value)) return invalid;
  const packaged: ReviewCriteriaIdentity["packaged"][number][] = [];
  for (const item of value) {
    const raw = asRecord(item);
    if (!raw || !validString(raw.path) || !validSha256(raw.sha256)) return invalid;
    packaged.push({ path: raw.path, sha256: raw.sha256 });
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
    const raw = asRecord(item);
    if (
      !raw ||
      !validString(raw.path) ||
      !validSha256(raw.sha256) ||
      !validSha256(raw.excerptSha256)
    ) {
      return invalid;
    }
    const selections = validSelections(raw.selections);
    if (!selections) return invalid;
    files.push({
      path: raw.path,
      selections,
      sha256: raw.sha256,
      excerptSha256: raw.excerptSha256,
    });
  }
  return valid(files);
}

function validInstructionFile(
  value: unknown,
): Validated<{ path: string; sha256: string; lines: number } | undefined> {
  const raw = asRecord(value);
  if (
    !raw ||
    !validString(raw.path) ||
    !validSha256(raw.sha256) ||
    typeof raw.lines !== "number" ||
    !Number.isSafeInteger(raw.lines) ||
    raw.lines < 0
  ) {
    return invalid;
  }
  return valid({ path: raw.path, sha256: raw.sha256, lines: raw.lines });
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
  const raw = asRecord(value);
  if (!raw) return invalid;
  const root = raw.root === undefined ? valid(undefined) : validInstructionFile(raw.root);
  if (!root.ok) return invalid;
  const indexed = validIndexed(raw.indexed);
  if (!indexed.ok) return invalid;
  const deleted = validDeleted(raw.deleted);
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
  const raw = asRecord(value);
  if (!raw) return { error: INVALID };
  const profile = validProfile(raw.profile);
  if (!profile.ok) return { error: INVALID };
  const packaged = validPackaged(raw.packaged);
  if (!packaged.ok) return { error: INVALID };
  const files = validFiles(raw.files);
  if (!files.ok) return { error: INVALID };
  const instructionFiles = validInstructions(raw.instructionFiles);
  if (!instructionFiles.ok) return { error: INVALID };
  return {
    identity: {
      ...(profile.value ? { profile: profile.value } : {}),
      packaged: packaged.value ?? [],
      files: files.value ?? [],
      instructionFiles: instructionFiles.value,
    },
  };
}
