import type { ReviewModelSelection } from "./types.ts";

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

/** Show only outstanding assignments when completed tasks have their own rows. */
export function reviewerLabel(details?: ReviewerModels, pending?: readonly string[]): string {
  if (details?.reviewerModelId) return details.reviewerModelId;
  return Object.entries(details?.reviewerModels ?? {})
    .filter(([id]) => !pending || pending.includes(id))
    .map(([id, model]) => `${id}: ${model}`)
    .join(" · ");
}
