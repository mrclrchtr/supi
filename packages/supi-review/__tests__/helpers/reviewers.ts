import { reviewerIdentity } from "../../src/reviewer-models.ts";
import { REVIEWER_DEFAULT_THINKING_LEVEL, type ReviewThinkingLevel } from "../../src/thinking.ts";
import { createReviewers, type ReviewerSettings } from "../../src/tool/review_run/reviewers.ts";
import type { ReviewModelSelection } from "../../src/types.ts";

/** Select the same Reviewer for all tasks of a test Review. */
export function testReviewers(
  model: ReviewModelSelection,
  level: ReviewThinkingLevel = REVIEWER_DEFAULT_THINKING_LEVEL,
  settings: ReviewerSettings = {},
) {
  const identity = reviewerIdentity(model, level);
  return createReviewers(() => ({ model, identity }), settings);
}
