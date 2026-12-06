import type { TruncationResult } from "@earendil-works/pi-coding-agent";
import { truncateHeadToSpill } from "@mrclrchtr/supi-core/spill";
import type { Static } from "typebox";
import type { modelOutputSchema } from "./result-schema.ts";

/** Result of preparing content for a tool response visible to the model. */
export interface ModelVisibleOutput {
  /** Text safe to return in a tool result. */
  text: string;
  /** Truncation metadata when truncation happened. */
  truncation?: TruncationResult;
  /** Temp file containing the full, untruncated output when truncation happened. */
  fullOutputPath?: string;
}

/** Project only public truncation metadata, without copying preview text or internal state. */
export function modelOutputMetadata(output: ModelVisibleOutput): Static<typeof modelOutputSchema> {
  return {
    truncated: output.truncation?.truncated === true,
    ...(output.fullOutputPath ? { fullOutputPath: output.fullOutputPath } : {}),
  };
}

/**
 * Prepare content for model-visible output within Pi's line and byte limits. When cut, the full
 * output is saved to a spill file and the notice names it and the `read` offset to continue at.
 */
export async function limitModelVisibleOutput(
  content: string,
  options: { tempPrefix: string; suffix: string },
): Promise<ModelVisibleOutput> {
  const output = truncateHeadToSpill(content, {
    owner: "web",
    name: `${options.tempPrefix}${options.suffix}`,
  });
  if (!output.truncated) return { text: content };
  if (output.spillError !== undefined) throw output.spillError;
  return {
    text: output.text,
    truncation: output.truncation,
    ...(output.fullOutputPath ? { fullOutputPath: output.fullOutputPath } : {}),
  };
}
