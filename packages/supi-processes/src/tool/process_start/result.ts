import { Type } from "typebox";
import type { Processes } from "../../session.ts";

export const outputSchema = Type.Object(
  {
    processId: Type.String(),
    status: Type.Literal("starting"),
    label: Type.String(),
  },
  { additionalProperties: false },
);

/** Confirmation, independent of how quickly Bash settles. */
export function launchResult(start: ReturnType<Processes["start"]>) {
  return {
    content: [{ type: "text" as const, text: `${start.processId} starting: ${start.label}` }],
    structuredContent: start,
    details: undefined,
  };
}
