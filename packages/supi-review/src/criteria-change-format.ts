import type { ReviewCriteriaChange, ReviewIssueIdentity } from "./criteria-types.ts";

/** Include the same provenance in reviewer packets and caller reports, never the body. */
export function formatIssueSource(issue: ReviewIssueIdentity): string {
  return `GitHub issue ${issue.githubIssue} (${issue.url}), fetched ${issue.fetchedAt}; SHA-256 ${issue.sha256}; sections (null = entire body): ${JSON.stringify(issue.selections)}; selected SHA-256 ${issue.excerptSha256}`;
}

/** Explain the precedence of the new criteria over checkpoint history in reviewer packets. */
export function criteriaChangeSection(changes: readonly ReviewCriteriaChange[]): string[] {
  if (changes.length === 0) {
    return [
      "",
      "## Review Criteria changes",
      "The Review Criteria and applicable Repository Instruction Files are unchanged from the previous Review Task. Current criteria in this packet govern the entire Review Follow-up.",
    ];
  }
  return [
    "",
    "## Review Criteria changes",
    "The Review Criteria changed since the previous Review Task. These differences are context only: the current criteria and Repository Instruction Files in this packet govern the entire Review Follow-up, not historical text.",
    ...(changes.some((change) => change.kind === "github-issue")
      ? [
          "Recheck previously accepted limitations against the current issue selection. A withdrawn or contradicted approval can be new evidence for reopening a finding.",
        ]
      : []),
    ...changes.map((change) => `- ${formatCriteriaChange(change, { detail: true })}.`),
  ];
}

/** Presentation options for one structured Review Criteria change. */
export interface CriteriaChangeFormatOptions {
  /** Include SHA-256 transitions in detailed packet output. */
  readonly detail?: boolean;
}

function hashTransition(change: {
  readonly status: "added" | "removed" | "changed";
  readonly previousSha256?: string | undefined;
  readonly currentSha256?: string | undefined;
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
    case "github-issue": {
      const selected = hashTransition({
        status: change.status,
        previousSha256: change.previousExcerptSha256,
        currentSha256: change.currentExcerptSha256,
      });
      return `GitHub issue ${change.githubIssue} ${change.status}; body${hashTransition(change)}; selected${selected}${selectionsNote(change)}`;
    }
    case "instruction-file":
      return `Repository instruction file ${JSON.stringify(change.path)} ${change.status}${detail ? hashTransition(change) : ""}`;
  }
}
