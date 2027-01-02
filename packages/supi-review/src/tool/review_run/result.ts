import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { type AgentRunContext, contextDelta } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewBatchHandle } from "../../background/handle.ts";
import type { PostReviewPolicy } from "../../config.ts";
import { reuseAssessments } from "../../feedback/assessment-reuse.ts";
import { formatFindingReference } from "../../reconciliation-types.ts";
import { type ReviewerModels, reviewerModels } from "../../reviewer-models.ts";
import type {
  ReviewBatchDetails,
  ReviewMode,
  ReviewReportReference,
  ReviewTaskResult,
  ReviewWorkspaceReceipt,
} from "../../types.ts";
import { AGENT_RESULT_TOOL_NAME } from "../names.ts";
import { createReviewReport } from "../review-report.ts";
import { verificationOffer } from "./batch-verification.ts";
import {
  createReviewCheckpoint,
  interruptionId,
  newReviewConversationId,
  reviewCheckpointResult,
} from "./checkpoint.ts";
import type {
  ReviewCheckpointPlan,
  ReviewRunCapture,
  ReviewRunContinuation,
  ReviewStoredTaskResult,
  ReviewTaskAssignment,
} from "./checkpoint-types.ts";
import { formatWorkspaceReceipt, type ReviewBatchFormatOptions } from "./format.ts";
import { withPostReviewInstruction } from "./post-policy.ts";
import { resumeInfo, resumeLines } from "./resume-info.ts";
import { reviewReportOutput, reviewStartOutput } from "./structured.ts";
import type { PreparedReview, runReview } from "./workflow.ts";

/** All delivered assessments describe the original frozen snapshot, including repeat reads. */
export const REVIEWED_STATE_NOTE =
  "Reviewed state: the frozen Review Workspace in the receipt above. The live checkout may differ since the Review started; check each finding against it before acting.";

/** Completed variant of the review_run workflow outcome. */
export type CompletedReviewOutcome = Extract<
  Awaited<ReturnType<typeof runReview>>,
  { kind: "completed" }
>;

export type ReviewRunResultDetails = Omit<ReviewBatchDetails, "results"> & {
  results: ReviewStoredTaskResult[];
  output: ReviewReportReference;
};

/** Stored checkpoints for one completed Review result. */
export interface ReviewCheckpointAssembly {
  readonly capture: ReviewRunCapture;
  /** Stable task identities allocated when a session-owned batch starts. */
  readonly conversationIds?: ReadonlyMap<string, string>;
  /** Continued task plans; fresh tasks in the same batch allocate new conversations. */
  readonly continuation?: ReviewRunContinuation;
}

/** Options for assembling one completed Review result. */
export interface BuildRunResultOptions extends ReviewRunResultOptions {
  readonly checkpoints?: ReviewCheckpointAssembly;
  /** Active ancestry for feedback reuse at delivery, never sent to the reviewer. */
  readonly branch?: readonly unknown[];
  /** Background identity and branch-specific delivery metadata; never part of a checkpoint. */
  readonly collection?: { batchId: string; delivery: NonNullable<ReviewBatchDetails["delivery"]> };
  /** Preassembled results for one collection after checkpoint payload selection. */
  readonly storedResults?: readonly ReviewStoredTaskResult[];
}

function checkpointPlans(
  outcome: CompletedReviewOutcome,
  { capture, continuation, conversationIds }: ReviewCheckpointAssembly,
): Map<string, ReviewCheckpointPlan> {
  const prepared = capture.prepared;
  if (!prepared) {
    throw new Error("Missing Review preparation capture for Review checkpoints.");
  }
  const { review, scope } = outcome.details;
  const plans = new Map<string, ReviewCheckpointPlan>();
  for (const task of review.tasks) {
    const continued = continuation?.tasks.get(task.id);
    if (continued) {
      plans.set(task.id, {
        taskId: task.id,
        conversationId: continued.conversationId,
        parentCheckpointId: continued.parentCheckpointId,
        predecessor: continued.predecessor,
        baseContext: continued.baseContext,
        assignment: continued.assignment,
        nextFindingNumber: continued.nextFindingNumber,
      });
      continue;
    }
    const criteriaDigest = prepared.criteriaDigests.get(task.id);
    if (!criteriaDigest) {
      throw new Error(`Missing Review Criteria digest for Review Task "${task.id}".`);
    }
    const assignment: ReviewTaskAssignment = {
      task,
      ...(review.sharedContext ? { sharedContext: review.sharedContext } : {}),
      scope: scope ?? {},
      repositoryRoot: prepared.repositoryRoot,
      requestedTarget: prepared.requestedTarget,
      resolvedTarget: prepared.snapshot.target,
      criteriaDigest,
    };
    plans.set(task.id, {
      taskId: task.id,
      conversationId:
        conversationIds?.get(task.id) ??
        continuation?.resume?.conversationId ??
        newReviewConversationId(),
      parentCheckpointId: null,
      assignment,
      nextFindingNumber: 1,
    });
  }
  return plans;
}

function unavailableTaskResult(
  result: ReviewTaskResult,
  reason: "missing-context" | "empty-delta",
): ReviewStoredTaskResult {
  return { ...result, checkpointUnavailable: reason };
}

function taskContext(capture: ReviewRunCapture, taskId: string): AgentRunContext | undefined {
  return capture.taskContexts?.get(taskId);
}

function storedTaskResult(
  result: ReviewTaskResult,
  plan: ReviewCheckpointPlan,
  capture: ReviewRunCapture,
): ReviewStoredTaskResult {
  if (result.status !== "completed" || capture.secondOpinion) return result;
  const findingReferences = result.findings.map((_, index) =>
    formatFindingReference(plan.nextFindingNumber + index),
  );
  const resultWithReferences: ReviewTaskResult = { ...result, findingReferences };
  const checkpointResult = reviewCheckpointResult(
    resultWithReferences,
    findingReferences,
    plan.nextFindingNumber + result.findings.length,
    plan.predecessor,
  );
  if (!checkpointResult) {
    throw new Error(`Completed Review Task "${result.taskId}" has no durable checkpoint result.`);
  }
  const prepared = capture.prepared;
  const criteriaIdentity = prepared?.criteriaIdentities.get(result.taskId);
  if (!prepared || !criteriaIdentity) {
    throw new Error(`Missing Review Criteria identity for Review Task "${result.taskId}".`);
  }
  const context = taskContext(capture, result.taskId);
  const checkpoint = createReviewCheckpoint({
    context,
    baseContext: plan.baseContext,
    predecessor: plan.predecessor,
    conversationId: plan.conversationId,
    parentCheckpointId: plan.parentCheckpointId,
    taskId: plan.taskId,
    assignment: plan.assignment,
    snapshot: prepared.snapshot,
    criteriaIdentity,
    result: checkpointResult,
  });
  if (!checkpoint)
    return unavailableTaskResult(resultWithReferences, context ? "empty-delta" : "missing-context");
  return {
    ...resultWithReferences,
    conversationId: plan.conversationId,
    checkpoint,
    matchesCommit: checkpoint.round?.matchesCommit === true,
    ...(result.assessment === "verification" &&
      prepared.snapshot.target.fromCommit !== plan.assignment.resolvedTarget.fromCommit && {
        rebasedVerification: true as const,
      }),
  };
}

/** Attach per-task checkpoints to one completed Review result without dropping sibling reports. */
export function assembleReviewStoredResults(
  outcome: CompletedReviewOutcome,
  checkpoints: ReviewCheckpointAssembly,
): readonly ReviewStoredTaskResult[] {
  const plans = checkpointPlans(outcome, checkpoints);
  return outcome.details.results.map((result) => {
    const plan = plans.get(result.taskId);
    if (!plan) {
      throw new Error(
        `Missing Review checkpoint plan for completed Review Task "${result.taskId}".`,
      );
    }
    const stored =
      result.status !== "completed"
        ? interruptedResult(result, plan, checkpoints)
        : storedTaskResult(result, plan, checkpoints.capture);
    const resumedFrom = checkpoints.continuation?.resume?.resumeId;
    return resumedFrom && (stored.status === "completed" || stored.interruption)
      ? { ...stored, resumedFrom }
      : stored;
  });
}

function interruptedResult(
  result: Exclude<ReviewTaskResult, { status: "completed" }>,
  plan: ReviewCheckpointPlan,
  assembly: ReviewCheckpointAssembly,
): ReviewStoredTaskResult {
  const { capture, continuation } = assembly;
  const { taskId } = result;
  const inspection = capture.interruptions?.get(taskId);
  if (!inspection) {
    return result.status !== "failed" && !result.resumeUnavailable
      ? { ...result, resumeUnavailable: "No usable inspection context." }
      : result;
  }
  const context = contextDelta(inspection.context, plan.baseContext);
  const criteriaDigest = capture.prepared?.criteriaDigests.get(taskId);
  if (!context || !capture.prepared || !criteriaDigest)
    return { ...result, resumeUnavailable: "Incomplete inspection context." };
  const data = {
    version: 1 as const,
    conversationId: plan.conversationId,
    parentCheckpointId: plan.parentCheckpointId,
    assignment: plan.assignment,
    verification: continuation?.tasks.get(taskId)?.verification,
    ...(capture.secondOpinion && { secondOpinion: capture.secondOpinion }),
    snapshot: capture.prepared.snapshot,
    criteriaDigest,
    inspection: { ...inspection, context },
  };
  const resumeId = interruptionId(data);
  if (resumeId === continuation?.resume?.resumeId)
    return {
      ...result,
      resumeUnavailable: "No new inspection context. This attempt did not consume the original ID.",
    };
  return { ...result, resumeId, interruption: { ...data, resumeId } };
}

/** Remove a stored checkpoint payload while keeping the task's conversation reference. */
export function withoutReviewCheckpoint(result: ReviewStoredTaskResult): ReviewStoredTaskResult {
  const {
    checkpoint: _checkpoint,
    interruption: _interruption,
    resumedFrom: _resumedFrom,
    ...withoutCheckpoint
  } = result;
  return withoutCheckpoint;
}

/** Presentation and feedback options of one assembled Review result. */
export interface ReviewRunResultOptions extends ReviewBatchFormatOptions {
  /** Whether the containing session branch owns the measured Review for feedback. */
  readonly feedbackAvailable?: boolean;
}

/**
 * Deliver a compact finding index alongside the full structured result.
 * `cwd` is the session working directory, recorded with a failed spill write.
 */
export function buildRunResult(
  outcome: CompletedReviewOutcome,
  postReviewPolicy: PostReviewPolicy,
  cwd: string,
  options: BuildRunResultOptions = {},
): AgentToolResult<ReviewRunResultDetails> {
  const { checkpoints, storedResults, feedbackAvailable, collection, branch, ...format } = options;
  const delivered: ReviewStoredTaskResult[] = storedResults
    ? [...storedResults]
    : checkpoints
      ? [...assembleReviewStoredResults(outcome, checkpoints)]
      : outcome.details.results;
  const results =
    feedbackAvailable && branch && outcome.details.executionId
      ? reuseAssessments(delivered, branch)
      : delivered;
  const baseDetails = {
    ...outcome.details,
    ...(outcome.details.secondOpinion
      ? { verificationUnavailable: "Second opinions do not save checkpoints." }
      : verificationOffer(results)),
    results,
    ...(collection && { delivery: collection.delivery }),
  };
  const output = createReviewReport(
    baseDetails,
    { reviewedStateNote: REVIEWED_STATE_NOTE, ...format },
    cwd,
  );
  // Detach the snapshot and checkpoints together: a tool_result hook may edit either in place.
  const details: ReviewRunResultDetails = {
    ...(storedResults ? structuredClone(baseDetails) : baseDetails),
    output: output.reference,
  };
  const text = withPostReviewInstruction(output.text, postReviewPolicy, details, {
    output: output.reference,
    ...(feedbackAvailable === undefined ? {} : { feedbackAvailable }),
  });
  return {
    content: [{ type: "text", text }],
    details,
    structuredContent: reviewReportOutput(
      details,
      collection && { batchId: collection.batchId, complete: true },
    ),
    ...(outcome.usage ? { usage: outcome.usage } : {}),
  };
}

/** Per-slot launch receipt. Only registered batches can be collected. */
export interface SecondOpinionStart {
  slot: number;
  model: string;
  status: "started" | "failed" | "aborted";
  batchId?: string;
  executionId?: string;
  reason?: string;
}

/** Details of a Background Review start result; the renderer reads them back. */
export interface BackgroundStartDetails
  extends ReviewerModels,
    Pick<ReviewBatchDetails, "resumeInfo"> {
  secondOpinions?: readonly SecondOpinionStart[];
  mode: "background";
  batchId: string;
  /** Stable execution identity of an opted-in measured Review; absent when unmeasured. */
  executionId?: string;
  targetTitle?: string;
  tasks?: Array<{ taskId: string; mode: ReviewMode; status: "running" }>;
  workspaceReceipt?: ReviewWorkspaceReceipt;
}

/** Whether review_run result details describe a Background Review start. */
export function isBackgroundStart(details: unknown): details is BackgroundStartDetails {
  return (
    typeof details === "object" &&
    details !== null &&
    (details as { mode?: unknown }).mode === "background" &&
    typeof (details as { batchId?: unknown }).batchId === "string"
  );
}

/** Start result of a Background Review: handle, tasks, and receipt, without findings or Usage. */
export function buildBackgroundStartResult(
  handle: ReviewBatchHandle,
  prepared: PreparedReview,
  secondOpinions?: SecondOpinionStart[],
): AgentToolResult<BackgroundStartDetails> {
  const receipt = resumeInfo(prepared.request);
  const tasks = handle.tasks.map((task) => ({ ...task, status: "running" as const }));
  const text = [
    `Background Review started: batch ${handle.batchId}.`,
    ...(prepared.pilot ? [`Review ID: ${prepared.pilot.executionId}`] : []),
    ...resumeLines(receipt.resumeInfo),
    `Target: ${prepared.snapshot.title}`,
    formatWorkspaceReceipt(prepared.workspace.receipt),
    `Tasks: ${tasks.map((task) => `${task.taskId} (${task.mode}, running)`).join(", ")}`,
    ...(secondOpinions?.map(
      (s) =>
        `Slot ${s.slot}: ${s.status}${s.batchId ? ` batch ${s.batchId}` : ""}${s.executionId ? `, Review ID: ${s.executionId}` : ""}${s.reason ? ` — ${s.reason}` : ""}`,
    ) ?? []),
    secondOpinions
      ? `Each batch normally sends its own Completion Notice. Collect separately with ${AGENT_RESULT_TOOL_NAME} using its batchId; do not wait for slots before acting on the primary.`
      : `Normally, one Completion Notice follows when every Review Task is terminal. Then collect the report with ${AGENT_RESULT_TOOL_NAME} ${JSON.stringify({ batchId: handle.batchId })}; do not poll.`,
    `After a stop, collect with ${AGENT_RESULT_TOOL_NAME} and wait: true without waiting for a notice.`,
  ].join("\n");
  return {
    content: [{ type: "text", text }],
    structuredContent: reviewStartOutput(
      handle.batchId,
      prepared.workspace.receipt,
      tasks,
      secondOpinions,
    ),
    details: {
      mode: "background",
      ...receipt,
      batchId: handle.batchId,
      ...(secondOpinions && { secondOpinions }),
      ...(prepared.pilot ? { executionId: prepared.pilot.executionId } : {}),
      targetTitle: prepared.snapshot.title,
      ...reviewerModels(prepared.review, prepared.request.reviewers),
      tasks,
      workspaceReceipt: prepared.workspace.receipt,
    },
  };
}
