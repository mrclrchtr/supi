import type { ReviewCriteriaChange } from "./criteria-types.ts";

/** Presentation options for one structured Review Criteria change. */
export interface CriteriaChangeFormatOptions {
  /** Include SHA-256 transitions in detailed packet output. */
  readonly detail?: boolean;
}

function hashTransition(change: {
  readonly status: "added" | "removed" | "changed";
  readonly previousSha256?: string;
  readonly currentSha256?: string;
}): string {
  if (change.status === "added") {
    return change.currentSha256 ? ` (SHA-256 ${change.currentSha256})` : "";
  }
  if (change.status === "removed") {
    return change.previousSha256 ? ` (previous SHA-256 ${change.previousSha256})` : "";
  }
  return change.previousSha256 && change.currentSha256
    ? ` (SHA-256 ${change.previousSha256} → ${change.currentSha256})`
    : "";
}

function selectionsNote(change: {
  readonly previousSelections?: readonly (readonly string[] | null)[];
  readonly currentSelections?: readonly (readonly string[] | null)[];
}): string {
  if (change.previousSelections === undefined || change.currentSelections === undefined) return "";
  return JSON.stringify(change.previousSelections) === JSON.stringify(change.currentSelections)
    ? ""
    : `; sections ${JSON.stringify(change.previousSelections)} → ${JSON.stringify(change.currentSelections)}`;
}

/** Format one Review Criteria change for the Reviewer Packet or parent-facing report. */
export function formatCriteriaChange(
  change: ReviewCriteriaChange,
  options: CriteriaChangeFormatOptions = {},
): string {
  const detail = options.detail === true;
  switch (change.kind) {
    case "profile-origin":
      return `Review Profile ${JSON.stringify(change.profile)} origin changed: ${change.previous ?? "none"} → ${change.current ?? "none"}`;
    case "packaged-criteria":
      return `Packaged criteria ${JSON.stringify(change.path)} ${change.status}${detail ? hashTransition(change) : ""}`;
    case "criteria-file":
      return `Review Criteria source ${JSON.stringify(change.path)} ${change.status}${detail ? hashTransition(change) : ""}${selectionsNote(change)}`;
    case "instruction-file":
      return `Repository instruction file ${JSON.stringify(change.path)} ${change.status}${detail ? hashTransition(change) : ""}`;
  }
}
