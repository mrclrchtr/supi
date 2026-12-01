/** Model choices that Antigravity can expose to a new Consultation. */
export const CURATED_MODELS = Object.freeze([
  "gemini-4-hydrogen-low",
  "gemini-4-hydrogen-medium",
  "gemini-4-hydrogen-high",
  "gemini-4-hydrogen-xhigh",
] as const);

/** A model in Antigravity's discovered catalogue. */
export type CuratedModel = (typeof CURATED_MODELS)[number];

/** Check whether an ID belongs to Antigravity's curated catalogue. */
export function isCuratedModel(value: unknown): value is CuratedModel {
  return typeof value === "string" && CURATED_MODELS.includes(value as CuratedModel);
}
