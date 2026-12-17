import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import type { AgentRunContext } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewBatchHandle } from "../../background/handle.ts";
import type { PostReviewPolicy } from "../../config.ts";
import { formatFindingReference } from "../../reconciliation-types.ts";
import type {
  ReviewBatchDetails,
  ReviewMode,
  ReviewReportReference,
  ReviewTaskResult,
  ReviewWorkspaceReceipt,
} from "../../types.ts";
import { AGENT_RESULT_TOOL_NAME } from "../names.ts";
import { createReviewReport } from "../review-report.ts";
import {
  createReviewCheckpoint,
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
import {
  formatReviewBatch,
  formatWorkspaceReceipt,
  type ReviewBatchFormatOptions,
} from "./format.ts";
import { withPostReviewInstruction } from "./post-policy.ts";
import type { PreparedReview, runReview } from "./workflow.ts";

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
  /** Continued task plans; fresh tasks in the same batch allocate new conversations. */
  readonly continuation?: ReviewRunContinuation;
}

/** Options for assembling one completed Review result. */
export interface BuildRunResultOptions extends ReviewRunResultOptions {
  readonly checkpoints?: ReviewCheckpointAssembly;
  /** Preassembled results for one collection after checkpoint payload selection. */
  readonly storedResults?: readonly ReviewStoredTaskResult[];
}

function checkpointPlans(
  outcome: CompletedReviewOutcome,
  capture: ReviewRunCapture,
  continuation: ReviewRunContinuation | undefined,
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
      resolvedTarget: prepared.resolvedTarget,
      criteriaDigest,
    };
    plans.set(task.id, {
      taskId: task.id,
      conversationId: newReviewConversationId(),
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
  if (result.status !== "completed") return result;
  const findingReferences = result.findings.map((_, index) =>
    formatFindingReference(plan.nextFindingNumber + index),
  );
  const resultWithReferences: ReviewTaskResult = { ...result, findingReferences };
  const checkpointResult = reviewCheckpointResult(
    resultWithReferences,
    findingReferences,
    plan.nextFindingNumber + result.findings.length,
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
  if (!context) return unavailableTaskResult(resultWithReferences, "missing-context");
  const checkpoint = createReviewCheckpoint({
    context,
    baseContext: plan.baseContext,
    conversationId: plan.conversationId,
    parentCheckpointId: plan.parentCheckpointId,
    taskId: plan.taskId,
    assignment: plan.assignment,
    snapshot: {
      target: prepared.resolvedTarget,
      diffHash: prepared.diffHash,
      matchesCommit: prepared.matchesCommit,
    },
    criteriaIdentity,
    result: checkpointResult,
  });
  if (!checkpoint) return unavailableTaskResult(resultWithReferences, "empty-delta");
  return { ...resultWithReferences, conversationId: plan.conversationId, checkpoint };
}

/** Attach per-task checkpoints to one completed Review result without dropping sibling reports. */
export function assembleReviewStoredResults(
  outcome: CompletedReviewOutcome,
  checkpoints: ReviewCheckpointAssembly,
): readonly ReviewStoredTaskResult[] {
  const plans = checkpointPlans(outcome, checkpoints.capture, checkpoints.continuation);
  return outcome.details.results.map((result) => {
    if (result.status !== "completed") return result;
    const plan = plans.get(result.taskId);
    if (!plan) {
      throw new Error(
        `Missing Review checkpoint plan for completed Review Task "${result.taskId}".`,
      );
    }
    return storedTaskResult(result, plan, checkpoints.capture);
  });
}

/** Remove a stored checkpoint payload while keeping the task's conversation reference. */
export function withoutReviewCheckpoint(result: ReviewStoredTaskResult): ReviewStoredTaskResult {
  if (!result.checkpoint) return result;
  const { checkpoint: _checkpoint, ...withoutCheckpoint } = result;
  return withoutCheckpoint;
}

/** Presentation and feedback options of one assembled Review result. */
export interface ReviewRunResultOptions extends ReviewBatchFormatOptions {
  /** Whether the containing session branch owns the measured Review for feedback. */
  readonly feedbackAvailable?: boolean;
}

/**
 * Bound the full batch report, spilling a long one, and assemble the model-facing result.
 * `cwd` is the session working directory, recorded with a failed spill write.
 */
export function buildRunResult(
  outcome: CompletedReviewOutcome,
  postReviewPolicy: PostReviewPolicy,
  cwd: string,
  options: BuildRunResultOptions = {},
): AgentToolResult<ReviewRunResultDetails> {
  const { checkpoints, storedResults, feedbackAvailable, ...format } = options;
  const results: ReviewStoredTaskResult[] = storedResults
    ? [...storedResults]
    : checkpoints
      ? [...assembleReviewStoredResults(outcome, checkpoints)]
      : outcome.details.results;
  const baseDetails = { ...outcome.details, results };
  const output = createReviewReport(formatReviewBatch(baseDetails, format), cwd);
  const details: ReviewRunResultDetails = { ...baseDetails, output: output.reference };
  const text = withPostReviewInstruction(output.text, postReviewPolicy, details, {
    output: output.reference,
    ...(feedbackAvailable === undefined ? {} : { feedbackAvailable }),
  });
  return {
    content: [{ type: "text", text }],
    details,
    ...(outcome.usage ? { usage: outcome.usage } : {}),
  };
}

/** Details of a Background Review start result; the renderer reads them back. */
export interface BackgroundStartDetails {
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
): AgentToolResult<BackgroundStartDetails> {
  const tasks = handle.tasks.map((task) => ({ ...task, status: "running" as const }));
  const text = [
    `Background Review started: batch ${handle.batchId}.`,
    `Target: ${prepared.snapshot.title}`,
    formatWorkspaceReceipt(prepared.workspace.receipt),
    `Tasks: ${tasks.map((task) => `${task.taskId} (${task.mode}, running)`).join(", ")}`,
    `One Completion Notice follows when every Review Task is terminal. Then collect the report with ${AGENT_RESULT_TOOL_NAME} ${JSON.stringify({ batchId: handle.batchId })}; do not poll.`,
  ].join("\n");
  return {
    content: [{ type: "text", text }],
    details: {
      mode: "background",
      batchId: handle.batchId,
      ...(prepared.pilot ? { executionId: prepared.pilot.executionId } : {}),
      targetTitle: prepared.snapshot.title,
      tasks,
      workspaceReceipt: prepared.workspace.receipt,
    },
  };
}
