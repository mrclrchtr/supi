import { type AcceptedLimitation, carriesOnEscalation } from "../../assessment.ts";
import { formatChangedCriteria } from "../../criteria-change-format.ts";
import {
  type ReviewFindingDispositionKind,
  type ReviewFindingReconciliation,
  type ReviewObligation,
  validateFindingReferences,
} from "../../reconciliation-types.ts";
import type {
  FindingCounts,
  ReviewBatchDetails,
  ReviewCheckpointUnavailableReason,
  ReviewFinding,
  ReviewScope,
  ReviewTaskResult,
} from "../../types.ts";
import { REVIEW_RUN_TOOL_NAME } from "../names.ts";
import { formatReviewUsage } from "../usage-format.ts";
import { appendAssessmentDetails, assessmentOverview, lineCount } from "./assessment-format.ts";
import { needsFreshAssessment, verificationBarrier } from "./batch-verification.ts";
import { requiresFullReview } from "./checkpoint-carry.ts";
import type { ReviewStoredTaskResult } from "./checkpoint-types.ts";
import { formatChildFailureDiagnostics } from "./child-failures.ts";
import { recoverySummary } from "./recovery-format.ts";
import { resumeLines } from "./resume-info.ts";
import { resumeHint } from "./resume-selector.ts";
import { pendingReviewTasks } from "./structured.ts";

/** Shared wording for compact, full and interactive reports. */
export function verificationLines(details: ReviewBatchDetails): string[] {
  if (details.followUpId)
    return [
      `Fix Verification: ${REVIEW_RUN_TOOL_NAME} tasks: [{ verify: { followUpId: "${details.followUpId}" } }]`,
    ];
  return details.verificationUnavailable
    ? [`Batch Fix Verification unavailable: ${details.verificationUnavailable}`]
    : [];
}

/** Repeated collections keep the conversation ID but may predate a newer checkpoint. */
export function continuationHint(result: ReviewStoredTaskResult): string {
  const full = needsFreshAssessment(result)
    ? "Start a fresh review for full reassessment after a rebase"
    : `If latest on this branch: ${REVIEW_RUN_TOOL_NAME} tasks: [{ continue: { conversationId } }] for full reassessment`;
  if (verificationBarrier(result)) {
    return full;
  }
  return `${full} or [{ verify: { conversationId } }] for partial fix checks only`;
}

/** Explain why a completed task preserved its report without a continuation checkpoint. */
export function formatCheckpointUnavailable(reason: ReviewCheckpointUnavailableReason): string {
  return reason === "missing-context"
    ? "Reviewer Session context was not captured"
    : "Reviewer Session captured no new context";
}

function appendCapabilityWarnings(lines: string[], result: ReviewTaskResult): void {
  for (const warning of result.capabilityWarnings ?? []) {
    lines.push(`Reviewer capability warning: ${warning.message}`);
  }
}

function formatFindingCounts(counts: FindingCounts): string {
  return `Findings: ${counts.total} total · ${counts.blocking} blocking · ${counts.nonBlocking} non-blocking · impact: ${counts.byImpact.high} high, ${counts.byImpact.medium} medium, ${counts.byImpact.low} low`;
}

function formatScopeFocus(scope: ReviewScope | undefined): string {
  const paths = scope?.paths;
  return paths?.length
    ? `path focus\n${paths.map((path) => `- ${JSON.stringify(path)}`).join("\n")}`
    : "repository-wide review";
}

/**
 * Parent-facing warning for a before commit that is not an ancestor of the after commit. The
 * caller chose `from`, so it is the one that can correct a wrong base.
 */
export function formatTargetDivergence(
  snapshot: ReviewBatchDetails["snapshot"],
): string | undefined {
  const divergence = snapshot.divergedFrom;
  if (!divergence) return undefined;
  const from = snapshot.target.fromCommit;
  return divergence.mergeBase
    ? `from ${from} is not an ancestor of the reviewed state (merge base ${divergence.mergeBase}). The reviewed change also reverses the commits only from contains; changing the base needs a fresh review; pass the merge base as from to review only this side's own changes.`
    : `from ${from} has no merge base with the reviewed state; the reviewed change compares unrelated histories.`;
}

function appendSubmissionRecovery(lines: string[], result: ReviewTaskResult): void {
  const recovery = result.submissionRecovery;
  if (!recovery) return;
  lines.push(`Submission recovery: ${recoverySummary(recovery)}`);
  for (const { modelId, outcome, usage } of recovery.attempts) {
    lines.push(`- ${modelId}: ${outcome}${usage ? ` (${formatReviewUsage(usage)})` : ""}`);
  }
  if (recovery.declineReason) lines.push(`Recovery decline: ${recovery.declineReason}`);
}

function appendTaskStatus(
  lines: string[],
  result: ReviewTaskResult & { status: "failed" | "canceled" | "timeout" },
): void {
  lines.push(
    result.status === "failed"
      ? `Status: failed (${result.failureCode})`
      : result.status === "timeout"
        ? `Status: timeout (${result.timeoutMs} ms)`
        : "Status: canceled",
  );
  if (result.status === "failed" && result.failureReason) {
    lines.push(`Reason: ${result.failureReason}`);
  }
  if (result.diagnostics) lines.push("", ...formatChildFailureDiagnostics(result.diagnostics));
}

/** Renderer-neutral facts of one predecessor reconciliation row. */
export interface ReconciliationEntryFacts {
  readonly referenceLabel: string;
  readonly disposition: ReviewFindingDispositionKind | "accepted";
  readonly title: string;
  readonly explanation: string;
  readonly carriedLabel: string;
}

/**
 * Validated stable per-task F# references from one completed result, when they align with its
 * findings and predecessor references. Never derives references from position; absent or invalid
 * data shows none.
 */
export function findingReferences(result: ReviewTaskResult): readonly string[] | undefined {
  if (result.status !== "completed") return undefined;
  const validation = validateFindingReferences(result.findingReferences, result.findings.length, {
    reconciliation: result.reconciliation,
    obligations: result.obligations,
  });
  return "references" in validation ? validation.references : undefined;
}

function reconciliationEntryFacts(
  entry: ReviewFindingReconciliation | AcceptedLimitation,
  findings: readonly ReviewFinding[],
  references: readonly string[] | undefined,
): ReconciliationEntryFacts {
  let referenceLabel = entry.reference;
  let title = entry.finding.title;
  if (entry.disposition === "open" && entry.currentFinding !== undefined) {
    const index = entry.currentFinding - 1;
    const target = references?.[index] ?? `current finding ${entry.currentFinding}`;
    referenceLabel += ` → ${target}`;
    const linked = findings[index];
    if (linked && linked.title !== title) title += ` (now: ${linked.title})`;
  }
  return {
    referenceLabel,
    disposition: entry.disposition,
    title,
    explanation: entry.explanation,
    carriedLabel: entry.disposition === "unverified" ? " (carried)" : "",
  };
}

function carriedObligationFacts(obligation: ReviewObligation): ReconciliationEntryFacts {
  return {
    referenceLabel: obligation.reference,
    disposition: "unverified",
    title: obligation.finding.title,
    explanation: obligation.explanation,
    carriedLabel: " (carried)",
  };
}

/** Shared reconciliation row facts for parent reports and TUI rendering. */
export function reconciliationFacts(
  result: Extract<ReviewTaskResult, { status: "completed" }>,
  references: readonly string[] | undefined = findingReferences(result),
): ReconciliationEntryFacts[] {
  const reconciliation = result.reconciliation ?? [];
  if (reconciliation.length === 0) {
    return (result.obligations ?? []).map(carriedObligationFacts);
  }
  const escalated = requiresFullReview(result);
  return reconciliation.map((entry) => {
    const facts = reconciliationEntryFacts(entry, result.findings, references);
    return escalated && carriesOnEscalation(entry)
      ? { ...facts, carriedLabel: " (reassess in full)" }
      : facts;
  });
}

interface IndexedFinding {
  finding: ReviewFinding;
  row: string;
}

function compareFindings(a: IndexedFinding, b: IndexedFinding): number {
  const priority = Number(b.finding.blocksAcceptance) - Number(a.finding.blocksAcceptance);
  if (priority) return priority;
  const left = a.finding.location;
  const right = b.finding.location;
  if (!left || !right) return Number(!left) - Number(!right);
  if (left.path !== right.path) return left.path < right.path ? -1 : 1;
  return left.startLine - right.startLine || left.endLine - right.endLine;
}

function appendCurrentFindings(
  lines: string[],
  result: Extract<ReviewTaskResult, { status: "completed" }>,
  index: IndexedFinding[],
  stableReferences: readonly string[] | undefined,
): void {
  if (result.findings.length === 0) return;
  lines.push("", "Current findings:");
  let offset = lineCount(lines) + 2;
  for (const [position, finding] of result.findings.entries()) {
    const reference = `[${result.taskId}#${position}] `;
    const stableReference = stableReferences?.[position] ? `[${stableReferences[position]}] ` : "";
    const heading = `- ${reference}${stableReference}${finding.title} [${finding.blocksAcceptance ? "blocking" : "non-blocking"}; impact ${finding.impact}; effort ${finding.effort}; confidence ${finding.confidence}]`;
    const location = finding.location;
    const source = location
      ? `${location.path}:${location.startLine}-${location.endLine}`
      : "no location";
    const block = [
      heading,
      ...(location ? [`  Location: ${source}`] : []),
      `  ${finding.description}`,
    ];
    lines.push("", ...block);
    const limit = lineCount(block);
    index.push({
      finding,
      row: `${heading} · ${source} · offset=${offset} limit=${limit}`.replace(/[\r\n]+/gu, " "),
    });
    offset += limit + 1;
  }
}

function taskHeader(result: ReviewTaskResult): string[] {
  const lines = ["", `## ${result.taskId}`, `Review Mode: ${result.mode}`];
  if (result.conversationId) {
    lines.push(
      `Conversation: ${result.conversationId} (Review Follow-up: ${continuationHint(result)})`,
    );
  }
  if (result.checkpointUnavailable) {
    lines.push(
      `Continuation unavailable: ${formatCheckpointUnavailable(result.checkpointUnavailable)}.`,
    );
  }
  if (result.audit) {
    lines.push(`Local replay: ${result.audit.artifactId} (expires ${result.audit.expiresAt})`);
  }
  appendCapabilityWarnings(lines, result);
  appendSubmissionRecovery(lines, result);
  if (result.status !== "completed") {
    appendTaskStatus(lines, result);
    const hint = resumeHint(result);
    if (hint) lines.push(hint);
    return lines;
  }

  lines.push(formatFindingCounts(result.findingCounts));
  if (result.criteriaCoverage.status === "incomplete") {
    lines.push(`Criteria coverage: incomplete — ${result.criteriaCoverage.reason}`);
  }
  if (result.obligations?.length) {
    lines.push(
      needsFreshAssessment(result) && verificationBarrier(result)
        ? `Unverified obligations: ${result.obligations.length}. Include these explicitly in the fresh review.`
        : `Unverified obligations: ${result.obligations.length} carried into the next Review Follow-up`,
    );
  }
  return lines;
}

function appendTaskResult(
  lines: string[],
  index: IndexedFinding[],
  result: ReviewTaskResult,
  profile: string | undefined,
): string[] {
  const overview = taskHeader(result);
  lines.push(...overview);
  if (result.status !== "completed") return overview;
  const stableReferences = findingReferences(result);
  const history = reconciliationFacts(result, stableReferences);
  appendAssessmentDetails(lines, overview, result, profile);
  appendCurrentFindings(lines, result, index, stableReferences);
  if (history.length) {
    lines.push("", "Predecessor reconciliation:");
    overview.push("Predecessor reconciliation:");
    for (const fact of history) {
      const row = `- ${fact.referenceLabel} · ${fact.disposition}${fact.carriedLabel}: ${fact.title}`;
      lines.push(row, `  ${fact.explanation}`);
      overview.push(row);
      if (fact.disposition === "unverified") overview.push(fact.explanation);
    }
  }
  return overview;
}

/** Render the actual frozen endpoints, not requested revisions or the current checkout. */
export function workspaceEndpoints(receipt: ReviewBatchDetails["workspaceReceipt"]): string {
  return [
    `from ${receipt.fromCommit ?? "none"}`,
    `to ${receipt.toCommit}`,
    receipt.includeUncommittedChanges ? "uncommitted changes included" : "committed state only",
  ].join(" · ");
}

/** One-line Review Workspace Receipt: the exact frozen state the Reviewers inspected. */
export function formatWorkspaceReceipt(receipt: ReviewBatchDetails["workspaceReceipt"]): string {
  return [
    `Workspace receipt: ${receipt.status}`,
    workspaceEndpoints(receipt),
    `${receipt.changedPathCount} changed paths`,
    receipt.observedDiffHash,
  ].join(" · ");
}

/** Presentation options for one formatted Review report. */
export interface ReviewBatchFormatOptions {
  /** Line placed under the receipt, such as the reviewed-state note of a Background Review. */
  readonly reviewedStateNote?: string;
  /**
   * Format a Review whose tasks are not all terminal: the heading says so, and each task without a
   * result appears in task order with `Status: running`.
   */
  readonly running?: boolean;
  /** Reason the batch ended without a complete Review. */
  readonly failure?: string;
}

/** Assemble the full report and its location-sorted index from the same finding blocks. */
export function formatReviewDelivery(
  details: ReviewBatchDetails,
  options: ReviewBatchFormatOptions,
) {
  const terminal = options.failure ? `# Review Failed\n\n${options.failure}` : "# Review Finished";
  const lines = [
    options.running
      ? pendingReviewTasks(details).length
        ? "# Review Still Running"
        : "# Finalizing Review"
      : terminal,
    "",
    ...(details.executionId ? [`Review ID: ${details.executionId}`] : []),
    ...resumeLines(details.resumeInfo),
    ...verificationLines(details),
    formatWorkspaceReceipt(details.workspaceReceipt),
  ];
  if (options.reviewedStateNote) lines.push(options.reviewedStateNote);
  const overview = [...lines, ...assessmentOverview(details, "index")];
  const metadata = [
    `Target: ${details.snapshot.title}`,
    `Focus: ${formatScopeFocus(details.scope)}`,
  ];
  const divergence = formatTargetDivergence(details.snapshot);
  if (divergence) metadata.push(`Target warning: ${divergence}`);
  const cleanup: string[] = [];
  if (details.cleanupWarning) {
    cleanup.push(
      "",
      `Review Workspace release warning: ${details.cleanupWarning.message}`,
      `Workspace: ${details.cleanupWarning.workspacePath}`,
      `Recovery: ${details.cleanupWarning.recoveryCommand}`,
    );
  }
  lines.push(
    ...assessmentOverview(details),
    ...metadata,
    ...formatChangedCriteria(details.results, "full").map((notice) => notice.text),
    ...cleanup,
  );
  const sections: string[] = [];
  const index: IndexedFinding[] = [];
  for (const task of details.review.tasks) {
    const result = details.results.find((candidate) => candidate.taskId === task.id);
    if (result) sections.push(...appendTaskResult(lines, index, result, task.profile));
    else if (options.running) {
      const pending = ["", `## ${task.id}`, `Review Mode: ${task.mode}`, "Status: running"];
      lines.push(...pending);
      sections.push(...pending);
    }
  }
  if (index.length)
    overview.push(
      "",
      "Current findings:",
      ...index.sort(compareFindings).map((entry) => entry.row),
    );
  overview.push(
    ...metadata,
    ...formatChangedCriteria(details.results, "overview").map((notice) => notice.text),
    ...cleanup,
    ...sections,
  );
  return { full: lines.join("\n"), overview: overview.join("\n") };
}

/** Format the complete report without writing a file. */
export function formatReviewBatch(
  details: ReviewBatchDetails,
  options: ReviewBatchFormatOptions = {},
): string {
  return formatReviewDelivery(details, options).full;
}
