import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { DeliveryDecision, RunConversationTask } from "@mrclrchtr/supi-agent-runtime/api";
import { type ReviewRunBatch, reportUncollectedWarning } from "../../background/batch.ts";
import { type ReviewBatchHandle, startReviewBatch } from "../../background/handle.ts";
import type { ReviewBatchOwner } from "../../background/owner.ts";
import type { ReviewConfig } from "../../config.ts";
import {
  UnreleasedReviewWorkspaceError,
  withReleaseWarning,
} from "../../workspace/review-workspace-owner.ts";
import {
  type additionalReview,
  recordRejectedOpinion,
  selectedRequest,
  supportsBackgroundReview,
} from "./additional.ts";
import { newReviewConversationId } from "./checkpoint.ts";
import type { ReviewRunCapture, ReviewStoredTaskResult } from "./checkpoint-types.ts";
import {
  type RunReviewExecuteOptions,
  reviewFailureError,
  type ToolContext,
} from "./execute-support.ts";
import type { ReviewExecutionUpdate } from "./execution.ts";
import type { ParsedRunReviewInput, ReviewRunMode } from "./input-schema.ts";
import {
  assembleReviewStoredResults,
  type CompletedReviewOutcome,
  type ReviewCheckpointAssembly,
  withoutReviewCheckpoint,
} from "./result.ts";
import {
  type ResolvedReviewSelection,
  reviewStartError,
  selectReviewTasks,
} from "./task-selection.ts";
import { discardPreparedReview, prepareReview, type RunReviewInput } from "./workflow.ts";

/** Inputs shared by foreground and background Review starts. */
export interface ReviewStart {
  readonly launchGroup?: { pending: boolean };
  readonly parsed: ParsedRunReviewInput;
  readonly callId: string;
  readonly options: RunReviewExecuteOptions;
  readonly secondOpinion?: NonNullable<ReturnType<typeof additionalReview>>["policy"];
  readonly config: ReviewConfig;
  readonly signal?: AbortSignal;
  readonly ctx: ToolContext;
  readonly mode: ReviewRunMode;
  readonly owner: ReviewBatchOwner;
  readonly foregroundUpdate?: (
    selection: ResolvedReviewSelection,
    request: RunReviewInput,
  ) => ReviewExecutionUpdate;
}

/** Record rejected Second Opinions only until preparation takes over the pilot. */
function admitReview(input: ReviewStart, selection: ResolvedReviewSelection) {
  const { owner, mode, options, config, signal, ctx, callId } = input;
  const capture: ReviewRunCapture = {};
  try {
    if (input.secondOpinion?.error) throw input.secondOpinion.error;
    const request = selectedRequest(
      ctx,
      { ...selection, capture, fresh: input.secondOpinion },
      config,
      { ...options, mode, ...(signal ? { signal } : {}) },
    );
    if (mode === "background" && !supportsBackgroundReview(ctx))
      throw new Error("Background Review requires TUI or RPC mode.");
    if (!owner.open(ctx)) throw new Error("The Review session is closed.");
    const launchId = owner.findLaunch(callId, ctx);
    if (mode === "background" && !launchId)
      throw new Error("The background launch is not on the active branch.");
    const onUpdate = input.foregroundUpdate?.(selection, request);
    if (mode === "background" && request.secondOpinion) signal?.throwIfAborted();
    return { request, capture, launchId, onUpdate };
  } catch (error) {
    recordRejectedOpinion(ctx, selection, config, {
      pilot: options.pilot,
      mode,
      signal,
      fresh: input.secondOpinion,
    });
    throw error;
  }
}

/** Reserve continued conversations until the session lists the batch, never until its result. */
export async function startReview(input: ReviewStart) {
  const { parsed, owner, mode, options, config, signal, ctx, callId } = input;
  const branch = ctx.sessionManager.getBranch();
  const selection = selectReviewTasks(parsed, branch, owner.conversations);
  const { continuation } = selection;
  const targets = continuation?.resume
    ? [continuation.resume]
    : [...(continuation?.tasks.values() ?? [])];
  try {
    return await owner.conversations.startReserved({ branch, targets }, async (assertCurrent) => {
      const { request, capture, launchId, onUpdate } = admitReview(input, selection);
      const conversationIds = new Map(
        selection.review.tasks.map(({ id }) => [
          id,
          continuation?.tasks.get(id)?.conversationId ??
            continuation?.resume?.conversationId ??
            newReviewConversationId(),
        ]),
      );
      const checkpoints = reviewBatchCheckpoints({ capture, continuation, conversationIds });
      const prepared = await prepareReview({ ...request, onUpdate });
      if (prepared.kind !== "prepared") throw reviewFailureError(prepared);
      const review = prepared.review;
      let handle: ReviewBatchHandle | undefined;
      try {
        assertCurrent(ctx.sessionManager.getBranch());
        const batch = await owner.start({
          launchGroup: input.launchGroup,
          callId,
          mode,
          launchId,
          ...(mode === "foreground" && { signal }),
          data: { postReviewPolicy: config.postReviewPolicy, checkpoints },
          begin: (control) => {
            handle = startReviewBatch(review, {
              signal: control.signal,
              onUpdate,
              onTaskResult: (batchId) => {
                control.taskSettled(batchId);
                if (mode === "background") options.indicator?.refresh();
              },
            });
            if (mode === "background") {
              // Branch changes and cancellation can prevent collection and completion notices.
              const started = handle;
              void started.result.then(() => {
                const warning = batchWarning(started);
                if (warning)
                  reportUncollectedWarning(ctx, control.signal, started.batchId, warning);
              });
            }
            return { result: Promise.resolve(handle) };
          },
        });
        if (mode === "background") options.indicator?.trackBackground(batch.handle, ctx);
        return {
          handle: batch.handle,
          review,
          deliver: () =>
            deliverReviewResults(
              owner.conversations,
              batch,
              callId,
              ctx.sessionManager.getBranch(),
            ),
        };
      } catch (error) {
        if (!handle) throw await discardPreparedReview(review, error);
        // The started Review releases its workspace itself.
        await handle.stop();
        throw withReleaseWarning(error, batchWarning(handle));
      }
    });
  } catch (error) {
    throw reviewStartError(error, Boolean(continuation?.resume));
  }
}

function batchWarning(handle: ReviewBatchHandle) {
  const failure = handle.failure();
  return failure instanceof UnreleasedReviewWorkspaceError
    ? failure.cleanupWarning
    : handle.outcome()?.details.cleanupWarning;
}

/** Stable identities and lazy checkpoint assembly for one session-owned batch. */
export type ReviewBatchCheckpoints = ReturnType<typeof reviewBatchCheckpoints>;

function reviewBatchCheckpoints(
  assembly: ReviewCheckpointAssembly & {
    readonly conversationIds: ReadonlyMap<string, string>;
  },
) {
  let results: readonly ReviewStoredTaskResult[] | undefined;
  return {
    assembly,
    stored(outcome: CompletedReviewOutcome) {
      results ??= assembleReviewStoredResults(outcome, assembly);
      return results;
    },
  };
}

function payloadId(result: ReviewStoredTaskResult) {
  return result.checkpoint?.checkpointId ?? result.interruption?.resumeId ?? null;
}

/** Only a completed task or a failed resume with a replacement inspection holds a settled lock. */
export function reviewConversationTasks({ handle, data }: ReviewRunBatch): RunConversationTask[] {
  const checkpoints = data.checkpoints;
  if (!checkpoints) return [];
  const { conversationIds, capture, continuation } = checkpoints.assembly;
  const outcome = handle.outcome();
  const stored = outcome && checkpoints.stored(outcome);
  const results = handle.snapshot().results;
  return Array.from(conversationIds, ([taskId, conversationId]): RunConversationTask => {
    const task = { taskId, conversationId };
    if (handle.failure()) return { ...task, state: { kind: "free" } };
    const result = results.find((item) => item.taskId === taskId);
    if (!result) return { ...task, state: { kind: "running" } };
    const assembled = stored?.find((item) => item.taskId === taskId);
    const renewing =
      result.status === "failed" &&
      continuation?.resume &&
      (assembled ? assembled.interruption : capture.interruptions?.has(taskId));
    if (result.status !== "completed" && !renewing) return { ...task, state: { kind: "free" } };
    return {
      ...task,
      state: assembled
        ? { kind: "assembled", payloadId: payloadId(assembled) }
        : { kind: "unassembled" },
    };
  });
}

function deliveryResult(
  result: ReviewStoredTaskResult,
  decision: DeliveryDecision,
): ReviewStoredTaskResult {
  if (decision === "include") return result;
  const repeat = withoutReviewCheckpoint(result);
  if (result.interruption) {
    if (decision === "repeat" || (repeat.status !== "failed" && repeat.status !== "timeout"))
      return repeat;
    const { resumeId: _id, ...unavailable } = repeat;
    return {
      ...unavailable,
      resumeUnavailable:
        "This inspection is superseded or reserved by another call. Check pending and newer results before starting a fresh review.",
    };
  }
  if (decision === "superseded") return { ...repeat, superseded: true };
  if (decision === "repeat" && result.checkpoint)
    return { ...repeat, repeatedCheckpointId: result.checkpoint.checkpointId };
  return repeat;
}

/** Select checkpoint and interruption payloads for a foreground report or background collection. */
export function deliverReviewResults(
  conversations: ReviewBatchOwner["conversations"],
  batch: ReviewRunBatch,
  callId: string,
  branch: readonly SessionEntry[],
): readonly ReviewStoredTaskResult[] {
  const outcome = batch.handle.outcome();
  if (!outcome || !batch.data.checkpoints) throw new Error("Missing Review checkpoint assembly.");
  const results = batch.data.checkpoints.stored(outcome);
  const decisions = conversations.deliver({
    batch,
    callId,
    branch,
    payloads: results.flatMap((result) => {
      const source = result.checkpoint ?? result.interruption;
      if (!source) return [];
      return [
        {
          payloadId: "checkpointId" in source ? source.checkpointId : source.resumeId,
          conversationId: source.conversationId,
          parentCheckpointId: source.parentCheckpointId,
        },
      ];
    }),
  });
  return results.map((result) => {
    const id = payloadId(result);
    return id === null ? result : deliveryResult(result, decisions.get(id) ?? "omit");
  });
}
