import { reviewFeedbackParameters } from "./input.ts";
import { reviewFeedbackOutputSchema } from "./structured.ts";

export const REVIEW_FEEDBACK_TOOL_NAME = "review_feedback";
export const REVIEW_FEEDBACK_TOOL_LABEL = "Record Finding Assessments";

/** Canonical provider-facing metadata for the review_feedback tool. */
export const reviewFeedbackSpec = {
  name: REVIEW_FEEDBACK_TOOL_NAME,
  label: REVIEW_FEEDBACK_TOOL_LABEL,
  // Appends compact assessments to the owning session outside model context.
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  parameters: reviewFeedbackParameters,
  outputSchema: reviewFeedbackOutputSchema,
} as const;
