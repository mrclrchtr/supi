import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type ReviewConfig, resolveReviewConfig } from "../../config.ts";
import { resolveAgentReviewModel } from "../../model.ts";
import { secondOpinionPilotActive } from "../../pilot-rollout.ts";
import type { ParsedRunReviewInput } from "./input-schema.ts";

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
  const seconds = entry.timeoutSeconds === undefined ? 600 : entry.timeoutSeconds;
  const valid = Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600;
  return { model: entry.model.trim(), timeoutMs: valid ? seconds * 1000 : 0 };
}

/** Snapshot for registration only; launch rechecks trust, configuration and model access. */
export function additionalSlotSnapshot(ctx?: ExtensionContext) {
  if (!secondOpinionPilotActive || !ctx || !supportsBackgroundReview(ctx)) return [];
  const { config } = resolveReviewConfig(ctx);
  if (!config.pilotEnabled) return [];
  return [1, 2].flatMap((slot) => {
    const entry = configuredSlot(config, slot);
    if (!entry) return [];
    const { model, timeoutMs } = entry;
    try {
      return [{ slot, model, available: timeoutMs > 0 && !!resolveAgentReviewModel(ctx, model) }];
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
  return {
    policy: { timeoutMs: entry.timeoutMs, slot, primaryExecutionId: parsed.primaryExecutionId },
    config: {
      ...config,
      agentModel: entry.model,
      profileModels: {},
      recoveryModel: "disabled",
      reviewerCodemodeEnabled: false,
      reviewerWebEnabled: false,
      postReviewPolicy: secondOpinionPilotActive ? config.postReviewPolicy : "report",
    } satisfies ReviewConfig,
  };
}
