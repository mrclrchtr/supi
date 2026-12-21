import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { Processes } from "../../session.ts";
import { processNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { parameters } from "./input.ts";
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
  prepareArguments(args: unknown) {
    // Reject non-boolean repeat values before Pi can coerce them.
    if (Value.Check(parameters, args)) return args;
    const [error] = Value.Errors(parameters, args);
    throw new Error(`Invalid process_start arguments${error.instancePath}: ${error.message}`);
  },
  createExecute(session: Processes): ToolDefinition<typeof parameters>["execute"] {
    // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
    return async (id, request, signal, _update, ctx) => {
      signal?.throwIfAborted();
      if (ctx.mode !== "tui" && ctx.mode !== "rpc")
        throw new Error("Background commands require a TUI or RPC session");
      return launchResult(session.start(id, ctx, request));
    };
  },
};
