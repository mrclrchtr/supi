import type { ReviewModelSelection, ReviewTaskResult } from "./types.ts";

/** Starting models for progress and receipts. Finished tasks report their own model. */
export interface ReviewerModels {
  reviewerModelId?: string;
  reviewerModels?: Record<string, string>;
}

/** Store the shared model once, or preserve task routing for mixed batches. */
export function reviewerModels(
  primary: ReviewModelSelection,
  routed?: ReadonlyMap<string, ReviewModelSelection>,
): ReviewerModels {
  if (!routed) return { reviewerModelId: primary.canonicalId };
  return {
    reviewerModels: Object.fromEntries([...routed].map(([id, model]) => [id, model.canonicalId])),
  };
}

/** Additional models that participated in recovery, excluding switches that never ran. */
export function recoveryModels(task: ReviewTaskResult): string[] {
  const attempts = task.submissionRecovery?.attempts ?? [];
  return [
    ...new Set(
      attempts
        .filter(
          (attempt) =>
            attempt.outcome !== "model-switch-failed" && attempt.modelId !== task.modelId,
        )
        .map((attempt) => attempt.modelId),
    ),
  ];
}

/** Compact model attribution shared by results and completion notices. */
export function resultModelLabel(modelId?: string, recovery?: string[]): string {
  if (!modelId) return "";
  return recovery?.length ? `${modelId} → recovery: ${recovery.join(", ")}` : modelId;
}

/** Show only outstanding assignments when completed tasks have their own rows. */
export function reviewerLabel(details?: ReviewerModels, pending?: readonly string[]): string {
  if (details?.reviewerModelId) return details.reviewerModelId;
  return Object.entries(details?.reviewerModels ?? {})
    .filter(([id]) => !pending || pending.includes(id))
    .map(([id, model]) => `${id}: ${model}`)
    .join(" · ");
}
