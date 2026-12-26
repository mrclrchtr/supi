import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { reportUncollectedWarning } from "../../background/batch.ts";
import { type ReviewBatchHandle, startReviewBatch } from "../../background/handle.ts";
import type { ReviewBatchOwner } from "../../background/owner.ts";
import { type ReviewConfig, resolveReviewConfig } from "../../config.ts";
import { reviewFeedbackAvailable } from "../../feedback/availability.ts";
import type { ReviewIndicatorRun } from "../../indicator/review-indicator.ts";
import type { ReviewBatchDetails, ReviewInput, ReviewScope } from "../../types.ts";
import {
  UnreleasedReviewWorkspaceError,
  withReleaseWarning,
} from "../../workspace/review-workspace-owner.ts";
import {
  additionalReview,
  planSecondOpinions,
  recordRejectedOpinion,
  selectedRequest,
  startSecondOpinions,
  supportsBackgroundReview,
} from "./additional.ts";
import { newReviewConversationId } from "./checkpoint.ts";
import type { ReviewRunCapture } from "./checkpoint-types.ts";
import {
  type RunReviewExecuteOptions,
  reviewFailureError,
  type ToolContext,
  type ToolExecute,
  withIgnoredSettingsNote,
  withSelection,
} from "./execute-support.ts";
import type { ReviewExecutionUpdate } from "./execution.ts";
import { deliverReviewResults, reviewBatchCheckpoints } from "./follow-up-collection.ts";
import {
  type ParsedRunReviewInput,
  parseRunReviewToolInput,
  type ReviewRunMode,
} from "./input-schema.ts";
import { buildBackgroundStartResult, buildRunResult } from "./result.ts";
import { resumeInfo } from "./resume-info.ts";
import { reviewProgressOutput } from "./structured.ts";
import {
  type ResolvedReviewSelection,
  reviewStartError,
  selectReviewTasks,
} from "./task-selection.ts";
import { discardPreparedReview, prepareReview, type RunReviewInput } from "./workflow.ts";

export type { RunReviewExecuteOptions } from "./execute-support.ts";

interface ReviewStart {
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
async function startReview(input: ReviewStart) {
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
        return { batch, handle: batch.handle, review };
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

/**
 * Default Review mode: background where the session can deliver a Completion Notice (TUI, RPC),
 * foreground in print and JSON mode, which end after the prompt.
 */
function defaultReviewRunMode(ctx: ToolContext): ReviewRunMode {
  return supportsBackgroundReview(ctx) ? "background" : "foreground";
}

function reviewProgress(input: { review: ReviewInput; scope: ReviewScope }) {
  const { review, scope } = input;
  return {
    completedCount: 0,
    totalCount: review.tasks.length,
    ...(review.sharedContext ? { sharedContext: review.sharedContext } : {}),
    ...(scope.paths?.length ? { scope } : {}),
    tasks: review.tasks,
    taskIds: review.tasks.map((task) => task.id),
  };
}

function makeForegroundUpdate(
  input: { review: ReviewInput; scope: ReviewScope },
  request: RunReviewInput,
  run: ReviewIndicatorRun | undefined,
  onUpdate: ((result: Parameters<ReviewExecutionUpdate>[0]) => void) | undefined,
): ReviewExecutionUpdate {
  const receipt = resumeInfo(request);
  const wrapped: ReviewExecutionUpdate = (result) => {
    run?.update(result.details);
    if (onUpdate) {
      const update = {
        ...result,
        details: { ...result.details, ...receipt },
        structuredContent: reviewProgressOutput(input.review.tasks, result.details),
      };
      onUpdate(update);
    }
  };
  wrapped({
    content: [{ type: "text", text: "Starting review…" }],
    details: reviewProgress(input),
  });
  return wrapped;
}

async function runForegroundReview(
  input: ReviewStart & {
    readonly ignoredProjectKeys: readonly string[];
    readonly onUpdate?: (result: Parameters<ReviewExecutionUpdate>[0]) => void;
  },
): Promise<AgentToolResult<unknown>> {
  const { owner, callId, options, config, ctx, ignoredProjectKeys, onUpdate } = input;
  let run: ReviewIndicatorRun | undefined;
  let cleanupWarning: ReviewBatchDetails["cleanupWarning"];
  try {
    const { batch, handle } = await startReview({
      ...input,
      foregroundUpdate(selection, request) {
        if (ctx.hasUI) run = options.indicator?.startForeground(ctx, selection.review.tasks.length);
        return makeForegroundUpdate(selection, request, run, onUpdate);
      },
    });
    const outcome = await handle.result;
    if (!outcome) throw handle.failure();
    cleanupWarning = outcome.details.cleanupWarning;
    const storedResults = deliverReviewResults(
      owner.conversations,
      batch,
      callId,
      ctx.sessionManager.getBranch(),
    );
    const built = buildRunResult(outcome, config.postReviewPolicy, ctx.cwd, {
      feedbackAvailable: reviewFeedbackAvailable(ctx, outcome.details.executionId),
      storedResults,
    });
    return withIgnoredSettingsNote(built, ignoredProjectKeys);
  } catch (error) {
    throw withReleaseWarning(error, cleanupWarning);
  } finally {
    run?.end();
  }
}

/** Factory for the review_run execute function; Reviews appear in the Review Indicator. */
export function makeRunReviewExecute(options: RunReviewExecuteOptions = {}): ToolExecute {
  // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
  return async (callId, params, signal, onUpdate, ctx) => {
    const parsed = parseRunReviewToolInput(params, options.parameters);
    const { config, ignoredProjectKeys } = resolveReviewConfig(ctx);
    if (parsed.resumeId && !ctx.isProjectTrusted())
      throw new Error("Resume requires a trusted project. Check /trust before retrying.");
    const plans = planSecondOpinions(parsed, config, ctx);
    const additional = additionalReview(parsed, config);
    const executeOptions = withSelection(options, parsed.selectedSlots);
    const owner = options.batchOwner?.();
    if (!owner) throw new Error("The Review session is closed.");
    const common = { parsed, callId, owner, config, ignoredProjectKeys, signal, ctx };
    if (plans || additional || (parsed.mode ?? defaultReviewRunMode(ctx)) === "background") {
      const launchGroup = plans && { pending: true };
      const primary = await startReview({
        mode: "background",
        ...common,
        launchGroup,
        options: executeOptions,
        config: additional?.config ?? config,
        secondOpinion: additional?.policy,
      });
      const extras =
        plans &&
        (await startSecondOpinions(plans, primary.review.pilot?.executionId, signal, (slot) =>
          startReview({ ...common, ...slot, options, launchGroup, mode: "background" }),
        ));
      if (launchGroup) launchGroup.pending = false;
      return withIgnoredSettingsNote(
        buildBackgroundStartResult(primary.handle, primary.review, extras),
        ignoredProjectKeys,
      );
    }
    const update = onUpdate as Parameters<typeof runForegroundReview>[0]["onUpdate"];
    return runForegroundReview({
      ...common,
      options: executeOptions,
      mode: "foreground",
      onUpdate: update,
    });
  };
}
