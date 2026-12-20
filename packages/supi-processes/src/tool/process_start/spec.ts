import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { Processes } from "../../session.ts";
import { processNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { launchResult } from "./result.ts";

const outputSchema = Type.Object(
  {
    processId: Type.String(),
    status: Type.Literal("starting"),
    label: Type.String(),
  },
  { additionalProperties: false },
);

const parameters = Type.Object(
  {
    command: Type.String({ pattern: "\\S" }),
    label: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/** A launch may have all the effects of Bash. */
export const startSpec = {
  name: "process_start",
  label: "Start process",
  namespace: processNamespace,
  description,
  parameters,
  outputSchema,
  reachesTools: () => ["bash"],
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  createExecute(session: Processes): ToolDefinition<typeof parameters>["execute"] {
    // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
    return async (_id, { command, label }, _signal, _update, ctx) => {
      return launchResult(session.start(ctx, command, label));
    };
  },
};
