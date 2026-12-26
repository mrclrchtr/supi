import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { type RunBatch, readResultCollection } from "@mrclrchtr/supi-agent-runtime/api";
import type { PostReviewPolicy } from "../config.ts";
import type { ReviewStoredTaskResult } from "../tool/review_run/checkpoint-types.ts";
import type { CompletedReviewOutcome } from "../tool/review_run/result.ts";
import type { ReviewWorkspaceCleanupWarning } from "../workspace/review-workspace.ts";
import { releaseWarningText } from "../workspace/review-workspace-owner.ts";
import type { ReviewBatchHandle } from "./handle.ts";

/**
 * Notify immediately, even when a branch change prevents collection. Pi stops rendering
 * before shutdown, so print uncollected commands to the terminal when the TUI exits.
 */
export function reportUncollectedWarning(
  ctx: ExtensionContext,
  shutdown: AbortSignal,
  batchId: string,
  warning: ReviewWorkspaceCleanupWarning,
): void {
  const message = releaseWarningText(warning);
  if (!shutdown.aborted || ctx.mode !== "tui") ctx.ui.notify(message, "warning");
  if (ctx.mode !== "tui") return;

  const report = () => {
    const delivered = ctx.sessionManager.getEntries().some((entry) => {
      const result = readResultCollection(entry);
      return result?.batchId === batchId && result.taskIds.length > 0;
    });
    if (!delivered) process.stderr.write(`${message}\n`);
  };
  if (shutdown.aborted) report();
  else shutdown.addEventListener("abort", report, { once: true });
}

/** Custom message type of Background Review Completion Notices. */
export const REVIEW_COMPLETION_MESSAGE_TYPE = "supi-review-completion";

/** Review data kept with each Background Review. */
export interface ReviewBatchData {
  /** Post-Review Policy configured when the Review started; applied to the complete report. */
  readonly postReviewPolicy: PostReviewPolicy;
  /**
   * Background collection hook: assemble stable task checkpoints and select the checkpoint
   * payloads for one collection call. Optional for tests and older bundled runtime batches.
   */
  readonly prepareCollection?: (
    callId: string,
    outcome: CompletedReviewOutcome,
    branch: readonly SessionEntry[],
  ) => readonly ReviewStoredTaskResult[];
}

/** One session-owned Background Review. */
export type ReviewRunBatch = RunBatch<ReviewBatchHandle, ReviewBatchData>;

/**
 * A running Review needs collection. After success or terminal failure, every task and its
 * Usage must have been delivered on the active branch.
 */
export function reviewNeedsCollection(
  batch: ReviewRunBatch,
  branch: readonly SessionEntry[],
  usageReported: (taskId: string) => boolean,
): boolean {
  const { handle } = batch;
  if (!handle.outcome() && !handle.failure()) return true;
  const collected = new Set<string>();
  for (const entry of branch) {
    const result = readResultCollection(entry);
    if (result?.batchId === handle.batchId) for (const id of result.taskIds) collected.add(id);
  }
  return handle
    .snapshot()
    .results.some(
      (task) => !collected.has(task.taskId) || (task.usage && !usageReported(task.taskId)),
    );
}
