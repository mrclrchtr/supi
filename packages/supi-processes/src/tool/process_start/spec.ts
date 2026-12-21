import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { maxTimeoutSeconds, type Processes } from "../../session.ts";
import { processNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { launchResult } from "./result.ts";

const outputSchema = Type.Object(
  {
    processId: Type.String(),
    status: Type.Literal("starting"),
    label: Type.String(),
    timeout: Type.Number(),
  },
  { additionalProperties: false },
);

const parameters = Type.Object(
  {
    command: Type.String({ pattern: "\\S" }),
    label: Type.Optional(Type.String()),
    timeout: Type.Optional(
      Type.Number({
        exclusiveMinimum: 0,
        maximum: maxTimeoutSeconds,
        description: "Bash timeout in seconds",
      }),
    ),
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
    return async (id, request, signal, _update, ctx) => {
      signal?.throwIfAborted();
      return launchResult(session.start(id, ctx, request));
    };
  },
};
