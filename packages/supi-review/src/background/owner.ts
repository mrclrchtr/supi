import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box } from "@earendil-works/pi-tui";
import {
  createRunConversations,
  type RunBatchOwner,
  type RunConversations,
  registerRunBatchOwner,
} from "@mrclrchtr/supi-agent-runtime/api";
import { reviewFeedbackAvailable } from "../feedback/availability.ts";
import { cancelReviewBatch } from "../tool/agent_cancel/result.ts";
import {
  buildReviewCompletionNotice,
  collectReviewBatch,
  reviewBatchProgress,
} from "../tool/agent_result/result.ts";
import {
  reviewConversationFormat,
  type StoredReviewRecord,
} from "../tool/review_run/checkpoint-record.ts";
import type { ReviewCheckpoint } from "../tool/review_run/checkpoint-types.ts";
import { reviewConversationTasks } from "../tool/review_run/follow-up-collection.ts";
import {
  REVIEW_COMPLETION_MESSAGE_TYPE,
  type ReviewBatchData,
  type ReviewRunBatch,
  reviewNeedsCollection,
} from "./batch.ts";
import type { ReviewBatchHandle } from "./handle.ts";
import { renderReviewCollection, renderReviewText } from "./render.ts";

type Batches = RunBatchOwner<ReviewBatchHandle, ReviewBatchData>;

/** Review batches and conversation locks belong to the same parent session. */
export type ReviewBatchOwner = Batches & {
  readonly conversations: RunConversations<ReviewCheckpoint, StoredReviewRecord, ReviewRunBatch>;
};

/**
 * Register Review as a Run Batch owner on every `session_start` and return the current
 * owner. Review formats collected results; the runtime owns notices, waiting, and Usage receipts
 * (runtime ADR 0014). One Completion Notice is sent per Background Review when all tasks finish.
 */
export function registerReviewBatchOwner(pi: ExtensionAPI): () => ReviewBatchOwner | undefined {
  let owner: ReviewBatchOwner | undefined;
  pi.on("session_start", () => {
    const current: Batches = registerRunBatchOwner<ReviewBatchHandle, ReviewBatchData>(pi, {
      source: "supi-review",
      noticeType: REVIEW_COMPLETION_MESSAGE_TYPE,
      noticeGranularity: "batch",
      buildNotice: buildReviewCompletionNotice,
      reconcile: (branch, releaseUnstored) => conversations.reconcile(branch, releaseUnstored),
      collection: {
        collect: (callId, batch, ctx) => {
          const executionId = batch.handle.outcome()?.details.executionId;
          const feedbackAvailable = reviewFeedbackAvailable(ctx, executionId);
          return collectReviewBatch(batch, ctx.cwd, {
            callId,
            conversations,
            branch: ctx.sessionManager.getBranch(),
            feedbackAvailable,
          });
        },
        cancel: (batch, { requested }, ctx) =>
          cancelReviewBatch(
            batch,
            requested,
            reviewNeedsCollection(
              batch,
              conversations.isCollected(batch, ctx.sessionManager.getBranch()),
              (taskId) => current.usageReported(batch, taskId),
            ),
          ),
        progress: reviewBatchProgress,
        renderResult: renderReviewCollection,
        renderCancel: (result, options, theme) => renderReviewText(result, options, theme),
        canceledMessages: {
          wait: "Review wait canceled.",
          collection: "Review collection canceled.",
        },
      },
    });
    const conversations = createRunConversations({
      batches: current,
      format: reviewConversationFormat,
      tasks: reviewConversationTasks,
    });
    owner = { ...current, conversations };
  });
  pi.on("session_shutdown", () => {
    owner = undefined;
  });
  pi.registerMessageRenderer(REVIEW_COMPLETION_MESSAGE_TYPE, (message, options, theme) => {
    const box = new Box(options.outputPad, 0, undefined);
    box.addChild(renderReviewText(message, options, theme));
    return box;
  });
  return () => owner;
}
