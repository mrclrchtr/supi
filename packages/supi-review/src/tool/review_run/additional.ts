import type { ReviewConfig } from "../../config.ts";
import { secondOpinionPilotActive } from "../../pilot-rollout.ts";
import type { ParsedRunReviewInput } from "./input-schema.ts";

const commit = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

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
  const reviewers = config.additionalReviewers;
  const entry = Array.isArray(reviewers) ? reviewers[slot - 1] : undefined;
  if (typeof entry?.model !== "string" || !/^\S+\/\S+$/.test(entry.model.trim()))
    throw new Error(
      `Configure review.additionalReviewers slot ${slot} with an explicit provider/model.`,
    );
  const seconds = entry.timeoutSeconds === undefined ? 600 : entry.timeoutSeconds;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600)
    throw new Error("Additional reviewer timeoutSeconds must be an integer from 1 to 3600.");
  return {
    policy: { timeoutMs: seconds * 1000, slot, primaryExecutionId: parsed.primaryExecutionId },
    config: {
      ...config,
      agentModel: entry.model.trim(),
      profileModels: {},
      recoveryModel: "disabled",
      reviewerCodemodeEnabled: false,
      reviewerWebEnabled: false,
      postReviewPolicy: secondOpinionPilotActive ? config.postReviewPolicy : "report",
    } satisfies ReviewConfig,
  };
}
