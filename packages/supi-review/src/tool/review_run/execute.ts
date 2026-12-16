import type { AgentToolResult, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  type AgentRunRegistry,
  createAgentRunProviderAuthority,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { LocalReviewAuditStore } from "../../audit/local-review-audit-store.ts";
import { type ReviewBatchHandle, startReviewBatch } from "../../background/handle.ts";
import type { ReviewBatchOwner } from "../../background/owner.ts";
import {
  formatIgnoredReviewSettingsNote,
  type PostReviewPolicy,
  type ReviewConfig,
  resolveReviewConfig,
} from "../../config.ts";
import { reviewFeedbackAvailable } from "../../feedback/availability.ts";
import type { ReviewIndicator } from "../../indicator/review-indicator.ts";
import {
  CURRENT_SESSION_REVIEW_MODEL,
  resolveAgentReviewModel,
  resolveRecoveryReviewModel,
} from "../../model.ts";
import type { ReviewPilotOptions } from "../../pilot/measure.ts";
import { resolveReviewThinkingLevel } from "../../thinking.ts";
import { captureReviewerWebTools } from "../../web-access.ts";
import type { ReviewExecutionUpdate } from "./execution.ts";
import {
  parseRunReviewToolInput,
  type ReviewRunMode,
  type runReviewSchema,
} from "./input-schema.ts";
import { buildBackgroundStartResult, buildRunResult } from "./result.ts";
import { prepareReview, type RunReviewInput, runReview } from "./workflow.ts";

function resolveReviewerModel(
  ctx: Parameters<Parameters<ExtensionAPI["registerTool"]>[0]["execute"]>[4],
  configuredModelId: string,
) {
  const reviewer = resolveAgentReviewModel(ctx, configuredModelId);
  if (!reviewer)
    throw new Error(`Configured reviewer model "${configuredModelId}" is unavailable.`);
  return reviewer;
}

function initialReviewProgress(input: ReturnType<typeof parseRunReviewToolInput>) {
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

/** Collaborators of the review_run execute function. */
export interface RunReviewExecuteOptions {
  /** Validate direct calls against the same profile enum exposed to the provider. */
  parameters?: typeof runReviewSchema;
  /** IDs admitted from the project, including overrides of packaged methods. */
  projectProfileIds?: readonly string[];
  localAuditStore?: LocalReviewAuditStore;
  registry?: AgentRunRegistry;
  /** Current Background Review owner; absent outside a session or without background support. */
  batchOwner?: () => ReviewBatchOwner | undefined;
  /** Footer Review Indicator of the session. */
  indicator?: ReviewIndicator;
  events?: Pick<ExtensionAPI["events"], "on" | "emit">;
  /** Session boundary for the local pilot measurement; active only while `review.pilotEnabled` is on. */
  pilot?: ReviewPilotOptions;
}

type ToolExecute = NonNullable<Parameters<ExtensionAPI["registerTool"]>[0]["execute"]>;
type ToolContext = Parameters<ToolExecute>[4];

/** Inputs of one Background Review start. */
interface BackgroundReviewStart {
  readonly callId: string;
  readonly owner: ReviewBatchOwner | undefined;
  readonly request: RunReviewInput;
  readonly postReviewPolicy: PostReviewPolicy;
  readonly ctx: ToolContext;
  readonly indicator?: ReviewIndicator;
}

/** Preserve an original startup failure as cause without changing the sanitized error message. */
function reviewFailureError(outcome: { reason: string; cause?: unknown }): Error {
  return outcome.cause === undefined
    ? new Error(outcome.reason)
    : new Error(outcome.reason, { cause: outcome.cause });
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
  const prepared = await prepareReview(start.request);
  if (prepared.kind !== "prepared") throw reviewFailureError(prepared);
  let handle: ReviewBatchHandle | undefined;
  try {
    await owner.start({
      callId,
      mode: "background",
      launchId,
      data: { postReviewPolicy: start.postReviewPolicy },
      begin: (control) => {
        handle = startReviewBatch(prepared.review, {
          signal: control.signal,
          onTaskResult: (batchId) => {
            control.taskSettled(batchId);
            start.indicator?.refresh();
          },
        });
        return { result: Promise.resolve(handle) };
      },
    });
  } catch (error) {
    if (handle) await handle.stop();
    else await prepared.review.workspace.cleanup();
    throw error;
  }
  if (!handle) throw new Error("The Background Review did not start.");
  start.indicator?.trackBackground(handle, ctx);
  return buildBackgroundStartResult(handle, prepared.review);
}

/** Whether the session can deliver a Completion Notice after the prompt (TUI, RPC). */
function supportsBackgroundReview(ctx: ToolContext): boolean {
  return ctx.mode === "tui" || ctx.mode === "rpc";
}

/**
 * Default Review mode: background where the session can deliver a Completion Notice (TUI, RPC),
 * foreground in print and JSON mode, which end after the prompt.
 */
function defaultReviewRunMode(ctx: ToolContext): ReviewRunMode {
  return supportsBackgroundReview(ctx) ? "background" : "foreground";
}

/** Resolve configuration and models into one Review request for either mode. */
function buildReviewRequest(
  ctx: ToolContext,
  input: ReturnType<typeof parseRunReviewToolInput>,
  config: ReviewConfig,
  options: RunReviewExecuteOptions & { signal?: AbortSignal; mode: ReviewRunMode },
): RunReviewInput {
  const { localAuditStore, registry, signal, mode } = options;
  const events = options.events ?? { on: () => () => {}, emit: () => {} };
  const reviewerThinkingLevel = resolveReviewThinkingLevel(config.reviewerThinkingLevel);
  const reviewerModel = resolveReviewerModel(ctx, config.agentModel);
  const auditStore = config.auditEnabled ? localAuditStore : undefined;
  const recoveryModel = resolveRecoveryReviewModel(ctx, config.recoveryModel);
  const pilot =
    config.pilotEnabled && options.pilot
      ? {
          ...options.pilot,
          available: () => resolveReviewConfig(ctx).config.pilotEnabled,
        }
      : undefined;
  return {
    cwd: ctx.cwd,
    providerAuthority: createAgentRunProviderAuthority(ctx.modelRegistry),
    target: input.target,
    review: input.review,
    scope: input.scope,
    reviewerModel,
    reviewerThinkingLevel,
    reviewerCodemodeEnabled: config.reviewerCodemodeEnabled,
    reviewerWebTools: captureReviewerWebTools(config.reviewerWebEnabled, events, ctx.cwd),
    ...(recoveryModel ? { recoveryModel } : {}),
    ...(config.recoveryModel !== "disabled" &&
    config.recoveryModel !== CURRENT_SESSION_REVIEW_MODEL &&
    !recoveryModel
      ? { recoveryModelId: config.recoveryModel }
      : {}),
    bootstrapCommand: config.bootstrapCommand,
    projectTrusted: ctx.isProjectTrusted(),
    projectProfileIds: options.projectProfileIds,
    ...(auditStore ? { auditStore } : {}),
    ...(registry ? { registry } : {}),
    ...(pilot ? { pilot: { ...pilot, delivery: mode } } : {}),
    ...(signal ? { signal } : {}),
  };
}

/** Tell the containing Agent which project review settings did not apply. */
function withIgnoredSettingsNote<T>(
  result: AgentToolResult<T>,
  ignoredProjectKeys: readonly string[],
): AgentToolResult<T> {
  if (ignoredProjectKeys.length === 0) return result;
  const note = formatIgnoredReviewSettingsNote(ignoredProjectKeys);
  return { ...result, content: [...result.content, { type: "text", text: note }] };
}

/** Factory for the review_run execute function; Reviews appear in the Review Indicator. */
export function makeRunReviewExecute(options: RunReviewExecuteOptions = {}): ToolExecute {
  // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
  return async (callId, params, signal, onUpdate, ctx) => {
    const input = parseRunReviewToolInput(params, options.parameters);
    const { config, ignoredProjectKeys } = resolveReviewConfig(ctx);
    const mode = input.mode ?? defaultReviewRunMode(ctx);
    const request = buildReviewRequest(ctx, input, config, { ...options, signal, mode });
    if (mode === "background") {
      const started = await startBackgroundReview({
        callId,
        owner: options.batchOwner?.(),
        request,
        postReviewPolicy: config.postReviewPolicy,
        ctx,
        ...(options.indicator ? { indicator: options.indicator } : {}),
      });
      return withIgnoredSettingsNote(started, ignoredProjectKeys);
    }
    const run = ctx.hasUI
      ? options.indicator?.startForeground(ctx, input.review.tasks.length)
      : undefined;
    const wrappedUpdate: ReviewExecutionUpdate = (result) => {
      run?.update(result.details);
      onUpdate?.(result);
    };
    wrappedUpdate({
      content: [{ type: "text", text: "Starting review…" }],
      details: initialReviewProgress(input),
    });
    try {
      const outcome = await runReview({ ...request, onUpdate: wrappedUpdate });
      if (outcome.kind !== "completed") throw reviewFailureError(outcome);
      const executionId = outcome.details.executionId;
      const feedbackAvailable = reviewFeedbackAvailable(ctx, executionId);
      return withIgnoredSettingsNote(
        buildRunResult(outcome, config.postReviewPolicy, ctx.cwd, { feedbackAvailable }),
        ignoredProjectKeys,
      );
    } finally {
      run?.end();
    }
  };
}
