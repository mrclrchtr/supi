/** Model choices that Antigravity can expose to a new Consultation. */
export const CURATED_MODELS = Object.freeze([
  "gemini-4-hydrogen-low",
  "gemini-4-hydrogen-medium",
  "gemini-4-hydrogen-high",
  "gemini-4-hydrogen-xhigh",
] as const);

/** A model in Antigravity's discovered catalogue. */
export type CuratedModel = (typeof CURATED_MODELS)[number];

/** What each curated model is for. The type requires a hint for every curated model. */
const CURATED_MODEL_HINTS: Readonly<Record<CuratedModel, string>> = Object.freeze({
  "gemini-4-hydrogen-low": "quick checks and simple questions",
  "gemini-4-hydrogen-medium": "web research and routine second opinions",
  "gemini-4-hydrogen-high": "design decisions and hard bugs",
  "gemini-4-hydrogen-xhigh": "the hardest problems only",
});

/**
 * Tell the calling agent how to choose among the available models.
 *
 * The curated IDs are one model at rising reasoning levels, so the guidance names the
 * trade-off once and then one use per available model.
 */
export function describeModelChoice(catalogue: readonly CuratedModel[]): string {
  const hints = catalogue.map((model) => `${model}: ${CURATED_MODEL_HINTS[model]}`).join("; ");
  return `Higher levels reason more deeply but are slower and cost more. ${hints}.`;
}

/** Check whether an ID belongs to Antigravity's curated catalogue. */
export function isCuratedModel(value: unknown): value is CuratedModel {
  return typeof value === "string" && CURATED_MODELS.includes(value as CuratedModel);
}
