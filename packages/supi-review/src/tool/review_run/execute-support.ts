import type { AgentToolResult, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  type AgentRunRegistry,
  createAgentRunProviderAuthority,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { LocalReviewAuditStore } from "../../audit/local-review-audit-store.ts";
import type { ReviewBatchOwner } from "../../background/owner.ts";
import {
  formatIgnoredReviewSettingsNote,
  type ReviewConfig,
  resolveReviewConfig,
} from "../../config.ts";
import type { ReviewIndicator } from "../../indicator/review-indicator.ts";
import {
  CURRENT_SESSION_REVIEW_MODEL,
  resolveAgentReviewModel,
  resolveRecoveryReviewModel,
} from "../../model.ts";
import type { ReviewPilotOptions } from "../../pilot/measure.ts";
import { reviewerIdentity } from "../../reviewer-models.ts";
import { resolveReviewThinkingLevel } from "../../thinking.ts";
import type {
  ReviewInput,
  ReviewModelSelection,
  ReviewScope,
  ReviewTargetSpec,
} from "../../types.ts";
import { captureReviewerWebTools } from "../../web-access.ts";
import type { ReviewWorkspaceCleanupWarning } from "../../workspace/review-workspace.ts";
import { withReleaseWarning } from "../../workspace/review-workspace-owner.ts";
import type { ReviewRunCapture, ReviewRunContinuation } from "./checkpoint-types.ts";
import type { ReviewRunMode, runReviewSchema } from "./input-schema.ts";
import { createReviewers } from "./reviewers.ts";
import type { RunReviewInput } from "./workflow.ts";

export type ToolExecute = NonNullable<Parameters<ExtensionAPI["registerTool"]>[0]["execute"]>;
export type ToolContext = Parameters<ToolExecute>[4];

/** Collaborators of the review_run execute function. */
export interface RunReviewExecuteOptions {
  /** Validate direct calls against the same profile enum exposed to the provider. */
  parameters?: typeof runReviewSchema;
  /** IDs admitted from the project, including overrides of packaged methods. */
  projectProfileIds?: readonly string[];
  localAuditStore?: LocalReviewAuditStore;
  registry?: AgentRunRegistry;
  /** Current Review owner; absent outside a session. */
  batchOwner?: () => ReviewBatchOwner | undefined;
  /** Footer Review Indicator of the session. */
  indicator?: ReviewIndicator;
  events?: Pick<ExtensionAPI["events"], "on" | "emit">;
  /** Session boundary for the local pilot measurement; active only while `review.pilotEnabled` is on. */
  pilot?: ReviewPilotOptions;
}

export interface ReviewRequestInput {
  readonly target: ReviewTargetSpec;
  readonly review: ReviewInput;
  readonly scope: ReviewScope;
  readonly continuation?: ReviewRunContinuation;
  readonly capture?: ReviewRunCapture;
}

function resolveReviewerModel(ctx: ToolContext, configuredModelId: string) {
  const reviewer = resolveAgentReviewModel(ctx, configuredModelId);
  if (!reviewer)
    throw new ReviewStartError(`Configured reviewer model "${configuredModelId}" is unavailable.`);
  return reviewer;
}

function reviewerSettings(config: ReviewConfig, { id, profile }: ReviewInput["tasks"][number]) {
  let override =
    profile && config.profileModels && Object.hasOwn(config.profileModels, profile)
      ? config.profileModels[profile]
      : undefined;
  if (typeof override === "string") override = { model: override };
  if (
    override !== undefined &&
    (!override || typeof override !== "object" || Array.isArray(override))
  )
    throw new Error(`Invalid model for Review Task "${id}".`);
  const { model = config.agentModel, thinkingLevel = config.reviewerThinkingLevel } =
    override ?? {};
  if (typeof model !== "string" || !model.trim())
    throw new Error(`Invalid model for Review Task "${id}".`);
  return {
    model,
    thinkingLevel: resolveReviewThinkingLevel(
      thinkingLevel,
      override?.thinkingLevel !== undefined
        ? `review.profileModels.${profile}.thinkingLevel`
        : undefined,
    ),
  };
}

/** Resolve all selected models and levels before starting any sibling, including restored assignments. */
function resolveReviewerModels(ctx: ToolContext, review: ReviewInput, config: ReviewConfig) {
  if (
    config.profileModels !== undefined &&
    (!config.profileModels ||
      typeof config.profileModels !== "object" ||
      Array.isArray(config.profileModels))
  )
    throw new Error("review.profileModels must map profile IDs to models.");
  const identities = new Map<
    string,
    { model: ReviewModelSelection; identity: ReturnType<typeof reviewerIdentity> }
  >();
  const resolved = new Map<string, ReviewModelSelection>();
  for (const task of review.tasks) {
    const { model: configured, thinkingLevel } = reviewerSettings(config, task);
    const model = resolved.get(configured) ?? resolveReviewerModel(ctx, configured);
    resolved.set(configured, model);
    identities.set(task.id, { model, identity: reviewerIdentity(model, thinkingLevel) });
  }
  if (!identities.size) throw new Error("Missing Review Task.");
  return (id: string) => {
    const selection = identities.get(id);
    if (!selection) throw new Error("Missing Review Task.");
    return selection;
  };
}

function primaryCapabilities(
  ctx: ToolContext,
  config: ReviewConfig,
  events: NonNullable<RunReviewExecuteOptions["events"]>,
) {
  const recoveryModel = resolveRecoveryReviewModel(ctx, config.recoveryModel);
  return {
    reviewerCodemodeEnabled: config.reviewerCodemodeEnabled,
    reviewerWebTools: captureReviewerWebTools(config.reviewerWebEnabled, events, ctx.cwd),
    recoveryModel,
    ...(config.recoveryModel !== "disabled" &&
    config.recoveryModel !== CURRENT_SESSION_REVIEW_MODEL &&
    !recoveryModel
      ? { recoveryModelId: config.recoveryModel }
      : {}),
  };
}

/** Resolve configuration and models into one Review request for either mode. */
export function buildReviewRequest(
  ctx: ToolContext,
  reviewInput: ReviewRequestInput,
  config: ReviewConfig,
  options: RunReviewExecuteOptions & {
    signal?: AbortSignal;
    mode: ReviewRunMode;
    secondOpinion?: RunReviewInput["secondOpinion"];
  },
): RunReviewInput {
  const { localAuditStore, registry, signal, mode, secondOpinion } = options;
  const events = options.events ?? { on: () => () => {}, emit: () => {} };
  const models = resolveReviewerModels(ctx, reviewInput.review, config);
  const auditStore = config.auditEnabled ? localAuditStore : undefined;
  const projectTrusted = ctx.isProjectTrusted();
  const reviewers = createReviewers(models, {
    providerAuthority: createAgentRunProviderAuthority(ctx.modelRegistry),
    projectTrusted,
    auditStore,
    registry,
    ...(secondOpinion
      ? {
          timeoutMs: secondOpinion.timeoutMs,
          submissionRecoveryEnabled: false,
          retrospectiveEnabled: false,
        }
      : primaryCapabilities(ctx, config, events)),
  });
  const pilot =
    config.pilotEnabled && options.pilot
      ? {
          ...options.pilot,
          available: () => resolveReviewConfig(ctx).config.pilotEnabled,
        }
      : undefined;
  return {
    cwd: ctx.cwd,
    target: reviewInput.target,
    review: reviewInput.review,
    scope: reviewInput.scope,
    reviewers,
    secondOpinion,
    bootstrapCommand: config.bootstrapCommand,
    projectTrusted,
    projectProfileIds: options.projectProfileIds,
    ...(pilot ? { pilot: { ...pilot, delivery: mode } } : {}),
    ...(signal ? { signal } : {}),
    ...(reviewInput.continuation ? { continuation: reviewInput.continuation } : {}),
    ...(reviewInput.capture ? { capture: reviewInput.capture } : {}),
  };
}

/** A curated preparation message safe to report separately from the underlying failure. */
export class ReviewStartError extends Error {}

/** Preserve an original startup failure as cause without changing the sanitized reason. */
export function reviewFailureError(outcome: {
  reason: string;
  cause?: unknown;
  cleanupWarning?: ReviewWorkspaceCleanupWarning;
}): unknown {
  const error =
    outcome.cause === undefined
      ? new ReviewStartError(outcome.reason)
      : new ReviewStartError(outcome.reason, { cause: outcome.cause });
  return withReleaseWarning(error, outcome.cleanupWarning);
}

/** Record intended slots only on the primary, including an explicit skip. */
export function withSelection(options: RunReviewExecuteOptions, selectedSlots?: readonly number[]) {
  return selectedSlots && options.pilot
    ? { ...options, pilot: { ...options.pilot, selectedSlots } }
    : options;
}

/** Tell the containing Agent which project review settings did not apply. */
export function withIgnoredSettingsNote<T>(
  result: AgentToolResult<T>,
  ignoredProjectKeys: readonly string[],
): AgentToolResult<T> {
  if (ignoredProjectKeys.length === 0) return result;
  const note = formatIgnoredReviewSettingsNote(ignoredProjectKeys);
  return { ...result, content: [...result.content, { type: "text", text: note }] };
}
