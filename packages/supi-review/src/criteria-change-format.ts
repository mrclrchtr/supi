import type { ReviewCriteriaChange, ReviewIssueIdentity } from "./criteria-types.ts";
import type { ReviewTaskResult } from "./types.ts";

type ReportView = "overview" | "full";

function issueHash(hash: string, view: ReportView) {
  return view === "overview" ? hash.slice(0, 12) : hash;
}

interface IssueGroup {
  source: ReviewIssueIdentity;
  selections: Map<string, { source: ReviewIssueIdentity; tasks: string[] }>;
}

/** Group only identical captures and selections. Prefixes are display-only. */
function issueLines(results: ReviewTaskResult[], view: ReportView) {
  const groups = new Map<string, IssueGroup>();
  for (const { taskId, issueSources } of results) {
    for (const source of issueSources ?? []) {
      const key = JSON.stringify([source.githubIssue, source.fetchedAt, source.sha256]);
      let group = groups.get(key);
      if (!group) {
        group = { source, selections: new Map() };
        groups.set(key, group);
      }
      const selection = JSON.stringify([source.selections, source.excerptSha256]);
      const row = group.selections.get(selection);
      if (row) row.tasks.push(taskId);
      else group.selections.set(selection, { source, tasks: [taskId] });
    }
  }
  const lines: string[] = [];
  for (const { source, selections } of groups.values()) {
    lines.push(
      `GitHub issue ${source.githubIssue} (${source.url}), fetched ${source.fetchedAt}; SHA-256 ${issueHash(source.sha256, view)}`,
    );
    for (const { source: selected, tasks } of selections.values()) {
      const label = selected.selections
        .map((path) => (path ? JSON.stringify(path) : "Entire issue"))
        .join(", ");
      lines.push(
        `  - ${tasks.join(", ")}: ${label}; selected SHA-256 ${issueHash(selected.excerptSha256, view)}`,
      );
    }
  }
  return lines;
}

/** Keep routine provenance distinct from changes that warrant attention in the TUI. */
export function formatChangedCriteria(results: ReviewTaskResult[], view: ReportView) {
  const lines: string[] = [];
  for (const { taskId, changedCriteriaFiles, criteriaChanges } of results) {
    if (changedCriteriaFiles?.length)
      lines.push(
        `Changed criteria files (${taskId}): ${changedCriteriaFiles.map((path) => JSON.stringify(path)).join(", ")}`,
      );
    if (criteriaChanges?.length)
      lines.push(
        `Review Criteria changes (${taskId}):`,
        ...criteriaChanges.map((change) => `- ${formatCriteriaChange(change, { view })}`),
      );
  }
  return [
    ...issueLines(results, view).map((text) => ({ kind: "source" as const, text })),
    ...lines.map((text) => ({ kind: "change" as const, text })),
  ];
}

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
  /** Shorten only issue digests in overview output. */
  readonly view?: ReportView;
}

function hashTransition(
  change: {
    readonly status: "added" | "removed" | "changed";
    readonly previousSha256?: string | undefined;
    readonly currentSha256?: string | undefined;
  },
  view: ReportView = "full",
): string {
  const previous = change.previousSha256 && issueHash(change.previousSha256, view);
  const current = change.currentSha256 && issueHash(change.currentSha256, view);
  if (change.status === "added") {
    return current ? ` (SHA-256 ${current})` : "";
  }
  if (change.status === "removed") {
    return previous ? ` (previous SHA-256 ${previous})` : "";
  }
  return previous && current ? ` (SHA-256 ${previous} → ${current})` : "";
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
      const selected = hashTransition(
        {
          status: change.status,
          previousSha256: change.previousExcerptSha256,
          currentSha256: change.currentExcerptSha256,
        },
        options.view,
      );
      return `GitHub issue ${change.githubIssue} ${change.status}; body${hashTransition(change, options.view)}; selected${selected}${selectionsNote(change)}`;
    }
    case "instruction-file":
      return `Repository instruction file ${JSON.stringify(change.path)} ${change.status}${detail ? hashTransition(change) : ""}`;
  }
}
