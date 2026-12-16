import type { AgentToolResult, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { CompletionNotice } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewRunBatch } from "../../background/batch.ts";
import type { ReviewBatchHandle } from "../../background/handle.ts";
import type { ReviewTaskResult } from "../../types.ts";
import { AGENT_RESULT_TOOL_NAME } from "../names.ts";
import { formatReviewBatch } from "../review_run/format.ts";
import { buildRunResult } from "../review_run/result.ts";
import { createReviewReport } from "../review-report.ts";

/**
 * Review's `agent_result` results for Background Reviews: collections, `wait` progress, and the
 * Completion Notice. The runtime owns the tool; Review supplies these results as batch owner.
 */

/** Note on every collected report: findings describe the frozen state, not the live checkout. */
export const REVIEWED_STATE_NOTE =
  "Reviewed state: the frozen Review Workspace in the receipt above. The live checkout may differ since the Review started; check each finding against it before acting.";

/** Build the single Completion Notice of a Review: identifiers and terminal status only. */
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
      tasks: tasks.map(({ taskId, mode, status }) => ({ taskId, mode, status })),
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

function stillRunningLine(handle: ReviewBatchHandle): string {
  const states = reviewTaskStates(handle);
  return `Background Review ${handle.batchId} is still running: ${states.map((task) => `${task.taskId} (${task.status})`).join(", ")}. The Post-Review Policy applies only to the complete report: wait for the Completion Notice or use wait: true; do not poll.`;
}

/** Status-only `agent_result` progress while a `wait: true` collection blocks. */
export function reviewBatchProgress(
  batch: ReviewRunBatch,
): AgentToolResult<Record<string, unknown>> {
  const { handle } = batch;
  return {
    content: [{ type: "text", text: stillRunningLine(handle) }],
    details: { batchId: handle.batchId, complete: false, taskStates: reviewTaskStates(handle) },
  };
}

/** Raw collection context for prepared background checkpoints. */
export interface ReviewCollectionContext {
  readonly callId: string;
  readonly branch: readonly SessionEntry[];
}

/**
 * Assemble one Background Review collection. A complete Review returns the Foreground Review
 * report, with the reviewed-state note and the Post-Review Policy. Before completion, the result
 * reports the finished task results beside the running tasks and omits the policy. A long report
 * keeps its head and spills the complete text, as in a Foreground Review. `cwd` is the session
 * working directory, recorded with a failed spill write.
 */
/** Collection options for prepared background checkpoints and branch-dependent feedback. */
export interface CollectReviewBatchOptions extends Partial<ReviewCollectionContext> {
  /** Whether the active branch owns the measured Review for feedback; defaults to available. */
  readonly feedbackAvailable?: boolean;
}

export function collectReviewBatch(
  batch: ReviewRunBatch,
  cwd: string,
  options: CollectReviewBatchOptions = {},
): AgentToolResult<Record<string, unknown>> {
  const { handle } = batch;
  const outcome = handle.outcome();
  if (outcome) {
    const prepared =
      options.callId !== undefined && options.branch !== undefined
        ? batch.data.prepareCollection?.(options.callId, outcome, options.branch)
        : undefined;
    const result = buildRunResult(outcome, batch.data.postReviewPolicy, cwd, {
      reviewedStateNote: REVIEWED_STATE_NOTE,
      ...(options.feedbackAvailable === undefined
        ? {}
        : { feedbackAvailable: options.feedbackAvailable }),
      ...(prepared ? { storedResults: prepared } : {}),
    });
    return {
      content: result.content,
      details: {
        ...result.details,
        batchId: handle.batchId,
        complete: true,
        tasks: outcome.details.results.map(({ taskId, status }) => ({ taskId, status })),
      },
    };
  }
  const details = handle.partialDetails();
  const output = createReviewReport(
    formatReviewBatch(details, { reviewedStateNote: REVIEWED_STATE_NOTE, running: true }),
    cwd,
  );
  return {
    content: [{ type: "text", text: `${stillRunningLine(handle)}\n\n${output.text}` }],
    details: {
      ...details,
      output: output.reference,
      batchId: handle.batchId,
      complete: false,
      // Only the complete report counts as collected: the Completion Notice still names every
      // task, and the report with the Post-Review Policy stays due. Usage receipts are separate.
      tasks: [],
      taskStates: reviewTaskStates(handle),
    },
  };
}
