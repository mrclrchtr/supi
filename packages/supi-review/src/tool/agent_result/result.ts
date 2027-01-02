import type { AgentToolResult, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { CompletionNotice } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewRunBatch } from "../../background/batch.ts";
import type { ReviewBatchHandle } from "../../background/handle.ts";
import type { ReviewBatchOwner } from "../../background/owner.ts";
import { sanitizeReviewFailureText } from "../../failure-text.ts";
import { restoreAssessments } from "../../feedback/assessment-reuse.ts";
import { reviewBatchToolResult } from "../../review-session-entry.ts";
import { recoveryModels } from "../../reviewer-models.ts";
import type { ReviewBatchDetails, ReviewTaskResult } from "../../types.ts";
import {
  releaseWarningText,
  UnreleasedReviewWorkspaceError,
} from "../../workspace/review-workspace-owner.ts";
import { AGENT_RESULT_TOOL_NAME } from "../names.ts";
import { buildRunResult, REVIEWED_STATE_NOTE } from "../review_run/result.ts";
import { reviewReportOutput } from "../review_run/structured.ts";
import { deliverReviewResults } from "../review-delivery.ts";
import { createReviewReport } from "../review-report.ts";

/**
 * Review's `agent_result` results for Background Reviews: collections, `wait` progress, and the
 * Completion Notice. The runtime owns the tool; Review supplies these results as batch owner.
 */

/**
 * Early reports deliver results but intentionally leave tasks[] empty for Completion Notices.
 * Stored deliveries include terminal failures, even for tasks without Usage or a checkpoint.
 */
function deliveryFor(
  batchId: string,
  results: readonly ReviewTaskResult[],
  branch: readonly SessionEntry[] = [],
): {
  delivery: NonNullable<ReviewBatchDetails["delivery"]>;
  previouslyComplete?: readonly unknown[];
} {
  let previouslyComplete: readonly unknown[] | undefined;
  const seen = new Set<string>();
  for (const entry of branch) {
    const saved = reviewBatchToolResult(entry);
    if (
      !saved ||
      (saved.isError && saved.details.terminalFailure !== true) ||
      saved.toolName !== AGENT_RESULT_TOOL_NAME ||
      saved.details.batchId !== batchId
    )
      continue;
    if (saved.details.complete === true) previouslyComplete ??= saved.details.results;
    for (const task of saved.details.results) {
      if (task && typeof task === "object" && "taskId" in task && typeof task.taskId === "string")
        seen.add(task.taskId);
    }
  }
  return {
    previouslyComplete,
    delivery: results.map(({ taskId }) => ({
      taskId,
      status: seen.has(taskId) ? "repeat" : "new",
    })),
  };
}

/** Only IDs and terminal status go into the notice text. UI details also identify the models. */
export function buildReviewCompletionNotice(
  batchId: string,
  tasks: readonly ReviewTaskResult[],
): CompletionNotice {
  return {
    content: `Background Review ${batchId} finished: ${tasks.map((task) => `${JSON.stringify(task.taskId)} ${task.status}`).join(", ")}. Collect the report with ${AGENT_RESULT_TOOL_NAME}.`,
    display: true,
    details: {
      batchId,
      taskIds: tasks.map((task) => task.taskId),
      tasks: tasks.map((task) => {
        const { taskId, mode, status, modelId } = task;
        const recovery = recoveryModels(task);
        return { taskId, mode, status, modelId, ...(recovery.length ? { recovery } : {}) };
      }),
    } as CompletionNotice["details"],
  };
}

/** Per-task state of a Background Review: the finished status, else `running`. */
function reviewTaskStates(handle: ReviewBatchHandle) {
  const finished = handle.snapshot().results;
  return handle.tasks.map((task) => {
    const result = finished.find((candidate) => candidate.taskId === task.taskId);
    return { taskId: task.taskId, mode: task.mode, status: result?.status ?? "running" };
  });
}

function stillRunningLine(
  handle: ReviewBatchHandle,
  states: ReturnType<typeof reviewTaskStates>,
): string {
  const phase = states.some((task) => task.status === "running") ? "still running" : "finalizing";
  return `Background Review ${handle.batchId} is ${phase}: ${states.map((task) => `${task.taskId} (${task.status})`).join(", ")}. The Post-Review Policy applies only to the complete report: wait for the Completion Notice or use wait: true; do not poll.`;
}

/** Status-only `agent_result` progress while a `wait: true` collection blocks. */
export function reviewBatchProgress(
  batch: ReviewRunBatch,
): AgentToolResult<Record<string, unknown>> {
  const { handle } = batch;
  const taskStates = reviewTaskStates(handle);
  const { reviewerModelId, reviewerModels } = handle.partialDetails();
  return {
    content: [{ type: "text", text: stillRunningLine(handle, taskStates) }],
    structuredContent: {
      kind: "review-progress",
      batchId: handle.batchId,
      tasks: taskStates,
    },
    details: {
      batchId: handle.batchId,
      complete: false,
      taskStates,
      reviewerModelId,
      reviewerModels,
    },
  };
}

/** Raw collection context for prepared background checkpoints. */
export interface ReviewCollectionContext {
  readonly callId: string;
  readonly branch: readonly SessionEntry[];
}

/** Collection options for prepared background checkpoints and branch-dependent feedback. */
export interface CollectReviewBatchOptions extends Partial<ReviewCollectionContext> {
  /** Select payloads against the active branch for session-owned batches. */
  readonly conversations?: ReviewBatchOwner["conversations"];
  /** Whether the active branch owns the measured Review for feedback; defaults to available. */
  readonly feedbackAvailable?: boolean;
}

/** Bound the diagnostic, never the recovery command. */
function terminalFailureText(failure: Error) {
  const unreleased = failure instanceof UnreleasedReviewWorkspaceError ? failure : undefined;
  const cause = unreleased ? unreleased.cause : failure;
  const reason =
    sanitizeReviewFailureText(cause instanceof Error ? cause.message : String(cause))
      .replace(/\s+/g, " ")
      .slice(0, 512) || "Unexpected review failure.";
  const cleanupWarning = unreleased?.cleanupWarning;
  const error = cleanupWarning ? `${reason} ${releaseWarningText(cleanupWarning)}` : reason;
  return { reason, error, cleanupWarning };
}

/** Partial collections index finished tasks but leave checkpoints and policy to final delivery. */
export function collectReviewBatch(
  batch: ReviewRunBatch,
  cwd: string,
  options: CollectReviewBatchOptions = {},
): AgentToolResult<Record<string, unknown>> {
  const { handle } = batch;
  // An execution that broke off never completes; do not report it as still running.
  const failure = handle.failure();
  if (failure) {
    const partial = handle.partialDetails();
    const { reason, error, cleanupWarning } = terminalFailureText(failure);
    const details = {
      ...partial,
      ...(cleanupWarning ? { cleanupWarning } : {}),
      delivery: deliveryFor(handle.batchId, partial.results, options.branch).delivery,
    };
    const tasks = details.results.map(({ taskId, status }) => ({ taskId, status }));
    const { batchId } = handle;
    const output = createReviewReport(
      details,
      {
        reviewedStateNote: REVIEWED_STATE_NOTE,
        failure: `Background Review ${batchId} failed: ${reason}`,
      },
      cwd,
    );
    return {
      isError: true,
      content: [{ type: "text", text: output.text }],
      structuredContent: {
        ...reviewReportOutput(details, { batchId, complete: false }),
        phase: "failed",
        error,
      },
      details: {
        ...details,
        batchId,
        tasks,
        complete: false,
        terminalFailure: true,
        failureReason: reason,
        error,
        output: output.reference,
      },
    };
  }
  const outcome = handle.outcome();
  if (outcome) {
    const prepared =
      options.conversations && options.callId !== undefined && options.branch !== undefined
        ? deliverReviewResults(options.conversations, batch, options.callId, options.branch)
        : undefined;
    const { delivery, previouslyComplete } = deliveryFor(
      handle.batchId,
      outcome.details.results,
      options.branch,
    );
    const result = buildRunResult(outcome, batch.data.postReviewPolicy, cwd, {
      collection: {
        batchId: handle.batchId,
        delivery,
      },
      feedbackAvailable: options.feedbackAvailable !== false && !previouslyComplete,
      ...(options.branch && { branch: options.branch }),
      ...(prepared
        ? {
            storedResults:
              previouslyComplete &&
              options.feedbackAvailable &&
              outcome.details.executionId &&
              options.branch
                ? restoreAssessments(
                    prepared,
                    previouslyComplete,
                    options.branch,
                    outcome.details.executionId,
                  )
                : prepared,
          }
        : {}),
    });
    return {
      content: result.content,
      structuredContent: result.structuredContent,
      details: {
        ...result.details,
        batchId: handle.batchId,
        complete: true,
        tasks: outcome.details.results.map(({ taskId, status }) => ({ taskId, status })),
      },
    };
  }
  const partial = handle.partialDetails();
  const taskStates = reviewTaskStates(handle);
  const details = {
    ...partial,
    delivery: deliveryFor(handle.batchId, partial.results, options.branch).delivery,
  };
  const output = createReviewReport(
    details,
    { reviewedStateNote: REVIEWED_STATE_NOTE, running: true },
    cwd,
  );
  return {
    structuredContent: reviewReportOutput(details, { batchId: handle.batchId, complete: false }),
    content: [{ type: "text", text: `${stillRunningLine(handle, taskStates)}\n\n${output.text}` }],
    details: {
      ...details,
      output: output.reference,
      batchId: handle.batchId,
      complete: false,
      // Only the complete report counts as collected: the Completion Notice still names every
      // task, and the report with the Post-Review Policy stays due. Usage receipts are separate.
      tasks: [],
      taskStates,
    },
  };
}
