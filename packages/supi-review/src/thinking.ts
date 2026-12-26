import { clampThinkingLevel, type Model, type ModelThinkingLevel } from "@earendil-works/pi-ai";

/** Pi thinking levels available in Review settings. */
export const REVIEW_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const satisfies readonly ModelThinkingLevel[];

/** A validated Pi thinking level used by Reviewer Sessions. */
export type ReviewThinkingLevel = (typeof REVIEW_THINKING_LEVELS)[number];

/** Default reasoning budget for Reviewer Sessions. */
export const REVIEWER_DEFAULT_THINKING_LEVEL: ReviewThinkingLevel = "max";
/**
 * Validate the configured Reviewer value at the point where it is needed.
 * A missing value uses the package default; invalid values fail closed.
 */
export function resolveReviewThinkingLevel(
  value: unknown,
  setting = "review.reviewerThinkingLevel",
): ReviewThinkingLevel {
  if (value === undefined) return REVIEWER_DEFAULT_THINKING_LEVEL;
  const normalized = typeof value === "string" ? value.trim() : undefined;
  if (normalized && REVIEW_THINKING_LEVELS.includes(normalized as ReviewThinkingLevel)) {
    return normalized as ReviewThinkingLevel;
  }
  throw new Error(
    `Invalid Reviewer thinking level ${describeValue(value)} in ${setting}. Supported values: ${REVIEW_THINKING_LEVELS.join(", ")}.`,
  );
}

/** Clamp a requested Review level to the selected model's capabilities. */
export function clampReviewThinkingLevel(
  // biome-ignore lint/suspicious/noExplicitAny: Model<any> is Pi's canonical type
  model: Model<any>,
  requested: ReviewThinkingLevel,
): ModelThinkingLevel {
  return clampThinkingLevel(model, requested);
}

function describeValue(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value.slice(0, 120));
  try {
    const encoded = JSON.stringify(value);
    return (encoded ?? String(value)).slice(0, 120);
  } catch {
    return String(value).slice(0, 120);
  }
}
