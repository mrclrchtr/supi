import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { Processes } from "../../session.ts";
import { processNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { stopResult } from "./result.ts";

const parameters = Type.Object(
  { processId: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);

/** A repeated request returns the current status without discarding the result. */
export const stopSpec = {
  name: "process_stop",
  label: "Stop process",
  namespace: processNamespace,
  description,
  parameters,
  outputSchema: Type.Object(
    {
      processId: Type.String(),
      status: Type.String({
        enum: ["stopping", "canceled", "timed_out", "succeeded", "failed", "error"],
      }),
    },
    { additionalProperties: false },
  ),
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  createExecute(session: Processes): ToolDefinition<typeof parameters>["execute"] {
    return async (_id, { processId }) => stopResult(session.stop(processId));
  },
};
