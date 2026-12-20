import { reviewRunOutputSchema } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewProfileSummary } from "../../profile-catalogue.ts";
import { REVIEW_RUN_TOOL_NAME } from "../names.ts";
import { runReviewSchema, runReviewSchemaFor } from "./input-schema.ts";

/** Bind the provider-facing schema to the session catalogue. */
export function reviewRunSpecFor(profiles: readonly ReviewProfileSummary[]) {
  return { ...reviewRunSpec, parameters: runReviewSchemaFor(profiles) };
}

export { REVIEW_RUN_TOOL_NAME };
export const REVIEW_RUN_TOOL_LABEL = "Run Review";

/** Canonical provider-facing metadata for the review_run tool. */
export const reviewRunSpec = {
  name: REVIEW_RUN_TOOL_NAME,
  label: REVIEW_RUN_TOOL_LABEL,
  // Starts model-backed Reviewer Sessions (optionally with Web tools) and may store replays.
  // Reviewers get bash; inspection-only is a protocol, not access control.
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  parameters: runReviewSchema,
  outputSchema: reviewRunOutputSchema,
  // Start Reviews only through direct model calls.
  exposure: "model-only",
} as const;
