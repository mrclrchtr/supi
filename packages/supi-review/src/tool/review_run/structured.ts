import type { ReviewOutput } from "@mrclrchtr/supi-agent-runtime/api";
import { carriesOnEscalation } from "../../assessment.ts";
import type {
  ReviewBatchDetails,
  ReviewFinding,
  ReviewTaskResult,
  ReviewWorkspaceReceipt,
} from "../../types.ts";
import { requiresFullReview } from "./checkpoint-carry.ts";
import type { ReviewExecutionProgressDetails } from "./execution.ts";
import type { SecondOpinionStart } from "./result.ts";

function publicReceipt({
  fromCommit,
  toCommit,
  includeUncommittedChanges,
  observedDiffHash,
}: ReviewWorkspaceReceipt) {
  return {
    ...(fromCommit && { fromCommit }),
    toCommit,
    includeUncommittedChanges,
    observedDiffHash,
  };
}

function publicFinding({
  title,
  description,
  blocksAcceptance,
  impact,
  effort,
  confidence,
  location,
}: ReviewFinding) {
  return {
    title,
    description,
    blocksAcceptance,
    impact,
    effort,
    confidence,
    ...(location && {
      location: { path: location.path, startLine: location.startLine, endLine: location.endLine },
    }),
  };
}

function publicResume(task: Exclude<ReviewTaskResult, { status: "completed" }>) {
  return {
    ...(task.resumeId && { resumeId: task.resumeId }),
    ...(task.resumeUnavailable && { resumeUnavailable: task.resumeUnavailable }),
  };
}

/** Project both live and checkpoint-bearing results without spreading session or evidence data. */
function publicTask(task: ReviewTaskResult) {
  const identity = {
    taskId: task.taskId,
    mode: task.mode,
    ...(task.issueSources && {
      issueSources: task.issueSources.map((issue) => ({
        ...issue,
        selections: issue.selections.map((section) => section && [...section]),
      })),
    }),
  };
  const { status } = task;
  if (status === "failed" || status === "timeout") {
    const resume = publicResume(task);
    return status === "timeout"
      ? { ...identity, status, timeoutMs: task.timeoutMs, ...resume }
      : { ...identity, status, failureCode: task.failureCode, ...resume };
  }
  if (status === "canceled") return { ...identity, status, ...publicResume(task) };
  const { criteriaCoverage, conversationId, checkpointUnavailable, findingReferences } = task;
  const completed = {
    ...identity,
    status,
    summary: task.summary,
    ...(conversationId && { conversationId }),
    ...(checkpointUnavailable && { checkpointUnavailable }),
    findings: task.findings.map(publicFinding),
    ...(findingReferences && { findingReferences: [...findingReferences] }),
    criteriaCoverage:
      criteriaCoverage.status === "complete"
        ? { status: criteriaCoverage.status }
        : { status: criteriaCoverage.status, reason: criteriaCoverage.reason },
    reconciliation: (task.reconciliation ?? []).map((entry) => ({
      reference: entry.reference,
      disposition: entry.disposition,
      title: entry.finding.title,
      blocksAcceptance: entry.finding.blocksAcceptance,
      carried:
        entry.disposition === "unverified" ||
        (requiresFullReview(task) && carriesOnEscalation(entry)),
      explanation: entry.explanation,
      ...("currentFinding" in entry &&
        entry.currentFinding !== undefined && { currentFinding: entry.currentFinding }),
    })),
    reopened: (task.reopened ?? []).map(({ reference, currentFinding, newEvidence }) => ({
      newEvidence,
      reference,
      currentFinding,
    })),
  };
  if (task.assessment !== "verification")
    return { ...completed, assessment: "full" as const, verdict: task.verdict };
  const coverage = task.coverage;
  const scope = { checked: coverage.checked, excluded: coverage.excluded };
  if (task.mode !== "change") throw new Error("Verification requires a change task.");
  return {
    ...completed,
    mode: task.mode,
    assessment: task.assessment,
    outcome: task.outcome,
    coverage:
      coverage.status === "complete"
        ? { ...scope, status: coverage.status }
        : { ...scope, status: coverage.status, reason: coverage.reason },
    accepted: task.accepted.map(({ reference, explanation, finding }) => ({
      reference,
      explanation,
      title: finding.title,
      blocksAcceptance: finding.blocksAcceptance,
    })),
  };
}

/** All task results can arrive before workspace cleanup releases the final report. */
export function pendingReviewTasks(details: ReviewBatchDetails) {
  return details.review.tasks
    .filter((task) => !details.results.some((result) => result.taskId === task.id))
    .map(({ id, mode }) => ({ taskId: id, mode, status: "running" as const }));
}

/** A collection may expose finished tasks before the final report and its policy are due. */
export function reviewReportOutput(
  details: ReviewBatchDetails,
  collection?: { batchId: string; complete: boolean },
): ReviewOutput {
  const report = {
    kind: "review" as const,
    workspaceReceipt: publicReceipt(details.workspaceReceipt),
    results: details.results.map(publicTask),
    ...(details.followUpId && { followUpId: details.followUpId }),
    ...(details.verificationUnavailable && {
      verificationUnavailable: details.verificationUnavailable,
    }),
  };
  if (!collection) return { ...report, complete: true };
  const pending = pendingReviewTasks(details);
  return {
    ...report,
    batchId: collection.batchId,
    complete: collection.complete,
    phase: collection.complete ? "complete" : pending.length ? "running" : "finalizing",
    pending,
    delivery: (details.delivery ?? []).map(({ taskId, status }) => ({ taskId, status })),
  };
}

/** The prepared workspace, not a result or an assessment. */
export function reviewStartOutput(
  batchId: string,
  receipt: ReviewWorkspaceReceipt,
  tasks: { taskId: string; mode: ReviewTaskResult["mode"]; status: "running" }[],
  secondOpinions?: SecondOpinionStart[],
): ReviewOutput {
  return {
    kind: "review-start",
    ...(secondOpinions && {
      secondOpinions: secondOpinions.map(({ slot, status, batchId, reason }) => ({
        slot,
        status,
        ...(batchId && { batchId }),
        ...(reason && { reason }),
      })),
    }),
    batchId,
    workspaceReceipt: publicReceipt(receipt),
    tasks: tasks.map(({ taskId, mode, status }) => ({ taskId, mode, status })),
  };
}

/** Progress includes task identities and execution state, never assignment text or worker paths. */
export function reviewProgressOutput(
  tasks: ReviewBatchDetails["review"]["tasks"],
  details: ReviewExecutionProgressDetails,
): ReviewOutput {
  return {
    kind: "review-progress",
    tasks: tasks.map(({ id, mode }) => ({
      taskId: id,
      mode,
      status: details.taskStates?.[id]?.status ?? "waiting",
    })),
  };
}
