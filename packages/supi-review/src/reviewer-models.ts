import { clampReviewThinkingLevel, type ReviewThinkingLevel } from "./thinking.ts";
import type { ReviewInput, ReviewModelSelection, ReviewTaskResult } from "./types.ts";

/** Model attribution and thinking levels visible to the workflow and pilot. */
export interface ReviewerIdentity {
  readonly modelId: string;
  readonly requestedThinkingLevel: ReviewThinkingLevel;
  readonly effectiveThinkingLevel: ReturnType<typeof clampReviewThinkingLevel>;
}

/** A private model selection paired with its workflow-visible identity. */
export interface ResolvedReviewer {
  readonly model: ReviewModelSelection;
  readonly identity: ReviewerIdentity;
}

/** One assignment resolved before any sibling starts. */
export function reviewerIdentity(
  model: ReviewModelSelection,
  requestedThinkingLevel: ReviewThinkingLevel,
): ReviewerIdentity {
  return {
    modelId: model.canonicalId,
    requestedThinkingLevel,
    effectiveThinkingLevel: clampReviewThinkingLevel(model.model, requestedThinkingLevel),
  };
}

/** Task routing is independent of whether the batch has one or several models. */
export interface ReviewerSelections {
  forTask(taskId: string): ReviewerIdentity;
}

/** Starting models for progress and receipts. Finished tasks report their own model. */
export interface ReviewerModels {
  reviewerModelId?: string;
  reviewerModels?: Record<string, string>;
}

/** Pilot batch identity and single-task resumes use the first assignment. */
export function firstReviewer({
  review,
  reviewers,
}: {
  review: ReviewInput;
  reviewers: ReviewerSelections;
}) {
  const [first] = review.tasks;
  if (!first) throw new Error("Missing Review Task.");
  return reviewers.forTask(first.id);
}

/** Store the shared model once, or preserve task routing for mixed batches. */
export function reviewerModels(review: ReviewInput, reviewers: ReviewerSelections): ReviewerModels {
  const entries = review.tasks.map(({ id }) => [id, reviewers.forTask(id).modelId] as const);
  const first = entries[0]?.[1];
  return entries.every(([, id]) => id === first)
    ? { reviewerModelId: first }
    : { reviewerModels: Object.fromEntries(entries) };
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
