import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type ReviewConfig, resolveReviewConfig } from "../../config.ts";
import { sanitizeReviewFailureText } from "../../failure-text.ts";
import { resolveAgentReviewModel } from "../../model.ts";
import { beginReviewPilot } from "../../pilot/measure.ts";
import { SLOT_TIMEOUT, validSlotTimeout } from "../../reviewer-values.ts";
import {
  clampReviewThinkingLevel,
  REVIEWER_DEFAULT_THINKING_LEVEL,
  type ReviewThinkingLevel,
  resolveReviewThinkingLevel,
} from "../../thinking.ts";
import {
  releaseWarningText,
  UnreleasedReviewWorkspaceError,
} from "../../workspace/review-workspace-owner.ts";
import type { ReviewRunCapture, SavedSecondOpinion } from "./checkpoint-types.ts";
import {
  buildReviewRequest,
  type ReviewRequestInput,
  ReviewStartError,
  type ToolContext,
} from "./execute-support.ts";
import type { ParsedRunReviewInput } from "./input-schema.ts";
import type { SecondOpinionStart } from "./result.ts";
import type { RunReviewInput } from "./workflow.ts";

const commit = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

/** Only persistent modes can deliver a background completion notice. */
export function supportsBackgroundReview(ctx: ExtensionContext) {
  return ctx.mode === "tui" || ctx.mode === "rpc";
}

/** Shared by the session-start snapshot and launch. Keep the model for failed attempts. */
function configuredSlot(config: ReviewConfig, slot: number) {
  const reviewers = config.additionalReviewers;
  const entry = Array.isArray(reviewers) ? reviewers[slot - 1] : undefined;
  if (typeof entry?.model !== "string" || !/^\S+\/\S+$/.test(entry.model.trim())) return;
  const seconds = entry.timeoutSeconds === undefined ? SLOT_TIMEOUT.default : entry.timeoutSeconds;
  const model = entry.model.trim();
  let thinkingLevel: ReviewThinkingLevel;
  try {
    thinkingLevel = resolveReviewThinkingLevel(
      entry.thinkingLevel === undefined
        ? config.additionalReviewerThinkingLevel
        : entry.thinkingLevel,
      entry.thinkingLevel === undefined
        ? "review.additionalReviewerThinkingLevel"
        : `review.additionalReviewers[${slot - 1}].thinkingLevel (slot ${slot})`,
    );
  } catch (error) {
    // Failed attempts need a valid pilot level; never launch with a fallback.
    return {
      model,
      thinkingLevel: REVIEWER_DEFAULT_THINKING_LEVEL,
      error:
        error instanceof Error ? error : new Error("Invalid additional reviewer thinking level."),
    };
  }
  if (!validSlotTimeout(seconds))
    return {
      model,
      thinkingLevel,
      error: new Error(
        `Additional reviewer timeoutSeconds must be an integer from ${SLOT_TIMEOUT.min} to ${SLOT_TIMEOUT.max}.`,
      ),
    };
  return { model, thinkingLevel, timeoutMs: seconds * 1000 };
}

/** Snapshot for registration only; launch rechecks trust, configuration and model access. */
export function additionalSlotSnapshot(ctx?: ExtensionContext) {
  if (!ctx || !supportsBackgroundReview(ctx)) return [];
  const { config } = resolveReviewConfig(ctx);
  if (!config.pilotEnabled || !Array.isArray(config.additionalReviewers)) return [];
  return config.additionalReviewers.flatMap((_, index) => {
    const slot = index + 1;
    const entry = configuredSlot(config, slot);
    if (!entry) return [];
    const { model, error } = entry;
    if (error) return [{ slot, model, available: false, invalid: true }];
    try {
      return [{ slot, model, available: !!resolveAgentReviewModel(ctx, model) }];
    } catch {
      return [{ slot, model, available: false }];
    }
  });
}

function validatePrimaryLink(parsed: ParsedRunReviewInput, config: ReviewConfig) {
  if (parsed.primaryExecutionId === undefined) return;
  if (parsed.additionalReviewer === undefined)
    throw new Error("A primary Review link requires additionalReviewer.");
  if (!config.pilotEnabled)
    throw new Error("Linking to a primary Review requires the Review Pilot.");
}

/** Validate every slot before committing to a primary launch. Provider health can still change. */
export function planSecondOpinions(
  parsed: ParsedRunReviewInput,
  config: ReviewConfig,
  ctx: ExtensionContext,
) {
  const group = parsed.secondOpinions;
  if (!group) return;
  if (!config.pilotEnabled) throw new Error("secondOpinions requires the Review Pilot.");
  return group.slots.map((slot) => {
    const request: ParsedRunReviewInput = {
      target: parsed.target,
      scope: parsed.scope,
      scopeProvided: parsed.scopeProvided,
      sharedContextProvided: false,
      mode: "background",
      additionalReviewer: slot,
      tasks: [{ kind: "fresh", task: group.task }],
    };
    const plan = additionalReview(request, config);
    if (!plan || plan.policy.error) throw plan?.policy.error ?? new Error("Invalid reviewer slot.");
    const model = plan.config.agentModel;
    if (!resolveAgentReviewModel(ctx, model))
      throw new Error(`Reviewer slot ${slot} is unavailable locally.`);
    return { ...plan, parsed: request, model, slot };
  });
}

type SlotPlan = NonNullable<ReturnType<typeof planSecondOpinions>>[number];

/** Bound and sanitize the reason, then append a failed workspace release in full. */
function startFailure(
  thrown: unknown,
  signal: AbortSignal | undefined,
): Pick<SecondOpinionStart, "status" | "reason"> {
  const unreleased = thrown instanceof UnreleasedReviewWorkspaceError ? thrown : undefined;
  const error = unreleased ? unreleased.cause : thrown;
  const warning = unreleased ? ` ${releaseWarningText(unreleased.cleanupWarning)}` : "";
  if (signal?.aborted) return { status: "aborted", reason: `Start canceled.${warning}` };
  const reason =
    error instanceof ReviewStartError
      ? sanitizeReviewFailureText(error.message).replace(/\s+/g, " ").slice(0, 512)
      : "";
  return { status: "failed", reason: `${reason || "Review preparation failed."}${warning}` };
}

/** Once the primary is owned, report each launch independently. Never expose raw provider errors. */
export function startSecondOpinions(
  plans: SlotPlan[],
  primaryExecutionId: string | undefined,
  signal: AbortSignal | undefined,
  start: (
    input: Pick<SlotPlan, "parsed" | "config"> & { secondOpinion: SlotPlan["policy"] },
  ) => Promise<{ handle: { batchId: string }; review: { pilot?: { executionId: string } } }>,
) {
  return Promise.all(
    plans.map(async ({ slot, model, parsed, config, policy }): Promise<SecondOpinionStart> => {
      try {
        signal?.throwIfAborted();
        if (!primaryExecutionId)
          return { slot, model, status: "failed", reason: "Primary measurement unavailable." };
        const { handle, review } = await start({
          parsed,
          config,
          secondOpinion: { ...policy, primaryExecutionId },
        });
        return {
          slot,
          model,
          status: "started",
          batchId: handle.batchId,
          executionId: review.pilot?.executionId,
        };
      } catch (error) {
        return { slot, model, ...startFailure(error, signal) };
      }
    }),
  );
}

/** A second opinion is an independent background batch, not another gate on the primary report. */
export function additionalReview(parsed: ParsedRunReviewInput, config: ReviewConfig) {
  const slot = parsed.additionalReviewer;
  validatePrimaryLink(parsed, config);
  if (slot === undefined) return;
  const target = parsed.target.committed;
  if (
    parsed.mode === "foreground" ||
    !commit.test(target?.from ?? "") ||
    !commit.test(target?.to ?? "")
  )
    throw new Error(
      "An additional reviewer requires background mode and full committed from/to hashes.",
    );
  const [selection] = parsed.tasks;
  if (
    parsed.tasks.length !== 1 ||
    selection?.kind !== "fresh" ||
    selection.task.mode !== "change" ||
    selection.task.profile ||
    !selection.task.instructions?.trim()
  )
    throw new Error(
      "An additional reviewer requires one fresh inline change task with instructions.",
    );
  const entry = configuredSlot(config, slot);
  if (!entry)
    throw new Error(
      `Configure review.additionalReviewers slot ${slot} with an explicit provider/model.`,
    );
  const { model, ...policy } = entry;
  return {
    policy: { ...policy, slot, primaryExecutionId: parsed.primaryExecutionId },
    config: additionalConfig(config, model, entry.thinkingLevel),
  };
}

function additionalConfig(
  config: ReviewConfig,
  model: string,
  thinkingLevel: ReviewThinkingLevel,
): ReviewConfig {
  return {
    ...config,
    agentModel: model,
    reviewerThinkingLevel: thinkingLevel,
    profileModels: {},
    recoveryModel: "disabled",
    reviewerCodemodeEnabled: false,
    reviewerWebEnabled: false,
  };
}

/** A slot may be reassigned or removed; never redirect saved evidence to its new model. */
function resumeAdditionalReview(saved: SavedSecondOpinion, config: ReviewConfig) {
  const { slot, primaryExecutionId, model, thinkingLevel } = saved;
  const current = configuredSlot(config, slot);
  return {
    policy: { slot, primaryExecutionId, timeoutMs: current?.timeoutMs ?? saved.timeoutMs },
    config: additionalConfig(config, model, thinkingLevel),
  };
}

/** Measure a rejected launch only before preparation takes ownership of the attempt. */
export function recordRejectedOpinion(
  ctx: ToolContext,
  selection: ReviewRequestInput,
  config: ReviewConfig,
  options: Pick<Parameters<typeof buildReviewRequest>[3], "pilot" | "mode" | "signal"> & {
    fresh?: NonNullable<ReturnType<typeof additionalReview>>["policy"];
  },
) {
  const saved = selection.continuation?.resume?.secondOpinion;
  const secondOpinion = saved ?? options.fresh;
  if (!secondOpinion || !config.pilotEnabled || !options.pilot) return;
  const pilot = beginReviewPilot(
    { ...options.pilot, delivery: options.mode },
    {
      cwd: ctx.cwd,
      review: selection.review,
      target: selection.target,
      secondOpinion,
      reviewerModel: { canonicalId: saved?.model ?? config.agentModel },
      reviewerThinkingLevel: secondOpinion.thinkingLevel,
    },
  );
  if (secondOpinion.primaryExecutionId) pilot?.checkPrimary();
  pilot?.settleBeforeTaskExecution(options.signal?.aborted ? "canceled" : "failed");
}

/** Resolve capabilities before launch and pin the effective reviewer in either delivery mode. */
export function selectedRequest(
  ctx: ToolContext,
  selection: ReviewRequestInput & {
    capture: ReviewRunCapture;
    fresh?: RunReviewInput["secondOpinion"];
  },
  config: ReviewConfig,
  options: Parameters<typeof buildReviewRequest>[3],
): RunReviewInput {
  const { capture, fresh } = selection;
  const saved = selection.continuation?.resume?.secondOpinion;
  const restored = saved && resumeAdditionalReview(saved, config);
  const secondOpinion = restored?.policy ?? fresh;
  let request: RunReviewInput;
  try {
    request = buildReviewRequest(ctx, selection, restored?.config ?? config, options);
  } catch (error) {
    if (saved && error instanceof ReviewStartError)
      throw new ReviewStartError(
        `Original reviewer model "${saved.model}" is unavailable. Restore access or start a fresh review.`,
        { cause: error },
      );
    throw error;
  }
  if (!secondOpinion) return request;
  const { slot, primaryExecutionId, timeoutMs } = secondOpinion;
  const { reviewerModel, reviewerThinkingLevel } = request;
  if (!reviewerThinkingLevel) throw new Error("Missing second opinion thinking level.");
  const effectiveThinkingLevel = clampReviewThinkingLevel(
    reviewerModel.model,
    reviewerThinkingLevel,
  );
  if (
    saved &&
    (saved.model !== reviewerModel.canonicalId ||
      saved.effectiveThinkingLevel !== effectiveThinkingLevel)
  )
    throw new Error("The original reviewer model or thinking level is no longer available.");
  capture.secondOpinion = {
    slot,
    primaryExecutionId,
    timeoutMs,
    model: reviewerModel.canonicalId,
    thinkingLevel: reviewerThinkingLevel,
    effectiveThinkingLevel,
  };
  return { ...request, secondOpinion };
}
