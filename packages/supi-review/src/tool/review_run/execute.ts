import type { AgentToolResult, SessionEntry } from "@earendil-works/pi-coding-agent";
import { type ReviewBatchHandle, startReviewBatch } from "../../background/handle.ts";
import type { ReviewBatchOwner } from "../../background/owner.ts";
import { type PostReviewPolicy, type ReviewConfig, resolveReviewConfig } from "../../config.ts";
import { reviewFeedbackAvailable } from "../../feedback/availability.ts";
import type { ReviewIndicator, ReviewIndicatorRun } from "../../indicator/review-indicator.ts";
import { beginReviewPilot } from "../../pilot/measure.ts";
import type { ReviewInput, ReviewScope } from "../../types.ts";
import { withReleaseWarning } from "../../workspace/review-workspace-owner.ts";
import {
  additionalReview,
  planSecondOpinions,
  startSecondOpinions,
  supportsBackgroundReview,
} from "./additional.ts";
import { readSavedReviewConversations } from "./checkpoint-record.ts";
import type { ReviewRunCapture } from "./checkpoint-types.ts";
import {
  buildReviewRequest,
  type ReviewRequestInput,
  type RunReviewExecuteOptions,
  reviewFailureError,
  type ToolContext,
  type ToolExecute,
  withIgnoredSettingsNote,
  withSelection,
} from "./execute-support.ts";
import type { ReviewExecutionUpdate } from "./execution.ts";
import {
  assertFollowUpParentsOnBranch,
  type ReviewAdvanceClaim,
  ReviewFollowUpClaims,
} from "./follow-up.ts";
import { prepareBackgroundCollection } from "./follow-up-collection.ts";
import {
  type ParsedRunReviewInput,
  parseRunReviewToolInput,
  type ReviewRunMode,
} from "./input-schema.ts";
import {
  buildBackgroundStartResult,
  buildRunResult,
  type ReviewCheckpointAssembly,
} from "./result.ts";
import { reviewProgressOutput } from "./structured.ts";
import {
  type ResolvedReviewSelection,
  resolveSelectionWithPendingClaims,
} from "./task-selection.ts";
import {
  discardPreparedReview,
  prepareReview,
  type RunReviewInput,
  runReview,
} from "./workflow.ts";

export type { RunReviewExecuteOptions } from "./execute-support.ts";

/** Raw inputs of one Background Review start. */
interface BackgroundReviewStart {
  readonly launchGroup?: { pending: boolean };
  readonly callId: string;
  readonly preparing: () => void;
  readonly owner: ReviewBatchOwner | undefined;
  readonly request: RunReviewInput;
  readonly claims: readonly AcquiredFollowUpClaim[];
  readonly followUpClaims: ReviewFollowUpClaims;
  readonly postReviewPolicy: PostReviewPolicy;
  readonly ctx: ToolContext;
  readonly indicator?: ReviewIndicator;
}

interface AcquiredFollowUpClaim {
  readonly taskId: string;
  readonly claim: ReviewAdvanceClaim;
}

/**
 * Start a Background Review: run the start boundary in the call, then hand the Reviewer Sessions
 * to the session as one Run Batch and return its handle. Setup failures fail the call and leave
 * no batch and no Review Workspace.
 */
async function startBackgroundReview(start: BackgroundReviewStart) {
  const { callId, owner, ctx } = start;
  if (!supportsBackgroundReview(ctx))
    throw new Error("Background Review requires TUI or RPC mode.");
  if (!owner?.open(ctx)) throw new Error("The Review session is closed.");
  const launchId = owner.findLaunch(callId, ctx);
  if (!launchId) throw new Error("The background launch is not on the active branch.");
  const claimsByTask = new Map(start.claims.map(({ taskId, claim }) => [taskId, claim] as const));
  const capture = start.request.capture;
  if (!capture) throw new Error("Missing Review capture for background checkpoint assembly.");
  const assembly: ReviewCheckpointAssembly = {
    capture,
    ...(start.request.continuation ? { continuation: start.request.continuation } : {}),
  };
  start.preparing();
  const prepared = await prepareReview(start.request);
  if (prepared.kind !== "prepared") throw reviewFailureError(prepared);
  let handle: ReviewBatchHandle | undefined;
  try {
    await owner.start({
      launchGroup: start.launchGroup,
      callId,
      mode: "background",
      launchId,
      data: {
        postReviewPolicy: start.postReviewPolicy,
        prepareCollection: start.request.secondOpinion
          ? undefined
          : prepareBackgroundCollection({
              assembly,
              followUpClaims: start.followUpClaims,
              claimsByTask,
              launchCallId: callId,
            }),
      },
      begin: (control) => {
        handle = startReviewBatch(prepared.review, {
          signal: control.signal,
          onTaskResult: (batchId, taskResult) => {
            control.taskSettled(batchId);
            start.indicator?.refresh();
            const renewing =
              assembly.continuation?.resume && capture.interruptions?.has(taskResult.taskId);
            claimsByTask.get(taskResult.taskId)?.taskSettled(taskResult.status, Boolean(renewing));
          },
        });
        return { result: Promise.resolve(handle) };
      },
    });
  } catch (error) {
    if (!handle) throw await discardPreparedReview(prepared.review, error);
    // The started Review releases its workspace itself.
    await handle.stop();
    throw withReleaseWarning(error, handle.outcome()?.details.cleanupWarning);
  }
  if (!handle) throw new Error("The Background Review did not start.");
  start.indicator?.trackBackground(handle, ctx);
  return { handle, review: prepared.review };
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
  run: ReviewIndicatorRun | undefined,
  onUpdate: ((result: Parameters<ReviewExecutionUpdate>[0]) => void) | undefined,
): ReviewExecutionUpdate {
  const wrapped: ReviewExecutionUpdate = (result) => {
    run?.update(result.details);
    if (onUpdate) {
      const update = {
        ...result,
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

function requestInput(
  selection: ResolvedReviewSelection,
  capture: ReviewRunCapture,
): ReviewRequestInput {
  return {
    target: selection.target,
    review: selection.review,
    scope: selection.scope,
    ...(selection.continuation ? { continuation: selection.continuation } : {}),
    capture,
  };
}

function acquireFollowUpClaims(input: {
  readonly followUpClaims: ReviewFollowUpClaims;
  readonly selection: ResolvedReviewSelection;
  readonly callId: string;
  readonly branch: readonly SessionEntry[];
  readonly mode?: "foreground" | "background";
}): AcquiredFollowUpClaim[] {
  const continuation = input.selection.continuation;
  const followUps: [string, { conversationId: string }][] = continuation?.resume
    ? [[continuation.resume.assignment.task.id, continuation.resume]]
    : [...(continuation?.tasks.entries() ?? [])];
  if (followUps.length === 0) return [];
  const claimed = input.followUpClaims.beginMany({
    conversationIds: followUps.map(([, followUp]) => followUp.conversationId),
    callId: input.callId,
    branch: input.branch,
    ...(input.mode ? { mode: input.mode } : {}),
  });
  const acquired: AcquiredFollowUpClaim[] = [];
  for (const [taskId, followUp] of followUps) {
    const claim = claimed.get(followUp.conversationId);
    if (!claim) throw new Error("Review Follow-up claims could not be acquired.");
    acquired.push({ taskId, claim });
  }
  return acquired;
}

async function runForegroundReview(input: {
  readonly parsed: ParsedRunReviewInput;
  readonly callId: string;
  readonly followUpClaims: ReviewFollowUpClaims;
  readonly executeOptions: RunReviewExecuteOptions;
  readonly config: ReviewConfig;
  readonly ignoredProjectKeys: readonly string[];
  readonly signal?: AbortSignal;
  readonly onUpdate?: (result: Parameters<ReviewExecutionUpdate>[0]) => void;
  readonly ctx: ToolContext;
}): Promise<AgentToolResult<unknown>> {
  const {
    parsed,
    callId,
    followUpClaims,
    executeOptions,
    config,
    ignoredProjectKeys,
    signal,
    onUpdate,
    ctx,
  } = input;
  const branch = ctx.sessionManager.getBranch();
  const selection = resolveSelectionWithPendingClaims(parsed, branch, followUpClaims);
  const claims = acquireFollowUpClaims({ followUpClaims, selection, callId, branch });
  const capture: ReviewRunCapture = {};
  let run: ReviewIndicatorRun | undefined;
  try {
    const request = buildReviewRequest(ctx, requestInput(selection, capture), config, {
      ...executeOptions,
      mode: "foreground",
      ...(signal ? { signal } : {}),
    });
    run = ctx.hasUI
      ? executeOptions.indicator?.startForeground(ctx, selection.review.tasks.length)
      : undefined;
    const wrappedUpdate = makeForegroundUpdate(selection, run, onUpdate);
    const outcome = await runReview({ ...request, onUpdate: wrappedUpdate });
    if (outcome.kind !== "completed") throw reviewFailureError(outcome);
    if (parsed.resumeId) assertResumeDelivery(parsed.resumeId, ctx.sessionManager.getBranch());
    if (selection.continuation && selection.continuation.tasks.size > 0) {
      assertFollowUpParentsOnBranch(
        ctx.sessionManager.getBranch(),
        [...selection.continuation.tasks.values()].map((followUp) => ({
          conversationId: followUp.conversationId,
          parentCheckpointId: followUp.parentCheckpointId,
        })),
      );
    }
    const executionId = outcome.details.executionId;
    const feedbackAvailable = reviewFeedbackAvailable(ctx, executionId);
    const built = buildRunResult(outcome, config.postReviewPolicy, ctx.cwd, {
      feedbackAvailable,
      checkpoints: {
        capture,
        ...(selection.continuation ? { continuation: selection.continuation } : {}),
      },
    });
    const result = withIgnoredSettingsNote(built, ignoredProjectKeys);
    for (const { taskId, claim } of claims) {
      const taskResult = built.details.results.find((candidate) => candidate.taskId === taskId);
      claim.delivered(Boolean(taskResult?.checkpoint || taskResult?.resumedFrom));
    }
    return result;
  } catch (error) {
    for (const { claim } of claims) claim.release();
    throw error;
  } finally {
    run?.end();
  }
}

async function runBackgroundReviewCall(input: {
  readonly launchGroup?: { pending: boolean };
  readonly parsed: ParsedRunReviewInput;
  readonly followUpClaims: ReviewFollowUpClaims;
  readonly callId: string;
  readonly options: RunReviewExecuteOptions;
  readonly secondOpinion?: NonNullable<ReturnType<typeof additionalReview>>["policy"];
  readonly config: ReviewConfig;
  readonly signal?: AbortSignal;
  readonly ctx: ToolContext;
}) {
  const { parsed, followUpClaims, callId, options, config, signal, ctx } = input;
  const branch = ctx.sessionManager.getBranch();
  const selection = resolveSelectionWithPendingClaims(parsed, branch, followUpClaims);
  const claims = acquireFollowUpClaims({
    followUpClaims,
    selection,
    callId,
    branch,
    mode: "background",
  });
  const capture: ReviewRunCapture = {};
  let preparing = false;
  try {
    if (input.secondOpinion?.error) throw input.secondOpinion.error;
    const request = buildReviewRequest(ctx, requestInput(selection, capture), config, {
      ...options,
      mode: "background",
      ...(signal ? { signal } : {}),
    });
    const started = await startBackgroundReview({
      launchGroup: input.launchGroup,
      preparing: () => {
        if (input.secondOpinion) signal?.throwIfAborted();
        preparing = true;
      },
      callId,
      owner: options.batchOwner?.(),
      request: { ...request, secondOpinion: input.secondOpinion },
      claims,
      followUpClaims,
      postReviewPolicy: config.postReviewPolicy,
      ctx,
      ...(options.indicator ? { indicator: options.indicator } : {}),
    });
    return started;
  } catch (error) {
    for (const { claim } of claims) claim.release();
    // Only preflight failures need a record here. Preparation owns all later outcomes.
    if (!preparing && input.secondOpinion && config.pilotEnabled && options.pilot) {
      const pilot = beginReviewPilot(
        { ...options.pilot, delivery: "background" },
        {
          cwd: ctx.cwd,
          review: selection.review,
          target: selection.target,
          secondOpinion: input.secondOpinion,
          reviewerModel: { canonicalId: config.agentModel },
          reviewerThinkingLevel: input.secondOpinion.thinkingLevel,
        },
      );
      if (input.secondOpinion.primaryExecutionId) pilot?.checkPrimary();
      pilot?.settleBeforeTaskExecution(signal?.aborted ? "canceled" : "failed");
    }
    throw error;
  }
}

function assertResumeDelivery(id: string, branch: readonly SessionEntry[]) {
  const saved = readSavedReviewConversations(branch);
  if (!saved.interruptions.has(id) || saved.consumed.has(id))
    throw new Error("Resume reference is stale or no longer on the active branch.");
}

/** Factory for the review_run execute function; Reviews appear in the Review Indicator. */
export function makeRunReviewExecute(options: RunReviewExecuteOptions = {}): ToolExecute {
  const followUpClaims = options.followUpClaims ?? new ReviewFollowUpClaims();
  // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
  return async (callId, params, signal, onUpdate, ctx) => {
    const parsed = parseRunReviewToolInput(params, options.parameters);
    const { config, ignoredProjectKeys } = resolveReviewConfig(ctx);
    if (parsed.resumeId && !ctx.isProjectTrusted())
      throw new Error("Resume requires a trusted project. Check /trust before retrying.");
    const plans = planSecondOpinions(parsed, config, ctx);
    const additional = additionalReview(parsed, config);
    const executeOptions = withSelection(options, parsed.selectedSlots);
    const common = { parsed, callId, followUpClaims, config, ignoredProjectKeys, signal, ctx };
    if (plans || additional || (parsed.mode ?? defaultReviewRunMode(ctx)) === "background") {
      const launchGroup = plans && { pending: true };
      const primary = await runBackgroundReviewCall({
        ...common,
        launchGroup,
        options: executeOptions,
        config: additional?.config ?? config,
        secondOpinion: additional?.policy,
      });
      const extras =
        plans &&
        (await startSecondOpinions(plans, primary.review.pilot?.executionId, signal, (slot) =>
          runBackgroundReviewCall({ ...common, ...slot, options, launchGroup }),
        ));
      if (launchGroup) launchGroup.pending = false;
      return withIgnoredSettingsNote(
        buildBackgroundStartResult(primary.handle, primary.review, extras),
        ignoredProjectKeys,
      );
    }
    const update = onUpdate as Parameters<typeof runForegroundReview>[0]["onUpdate"];
    return runForegroundReview({ ...common, executeOptions, onUpdate: update });
  };
}
