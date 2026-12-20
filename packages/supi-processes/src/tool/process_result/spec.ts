import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { Processes } from "../../session.ts";
import { processNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { processResult } from "./result.ts";

const outputSchema = Type.Object(
  {
    processId: Type.String(),
    status: Type.String({
      enum: [
        "starting",
        "running",
        "stopping",
        "canceled",
        "succeeded",
        "failed",
        "timed_out",
        "error",
      ],
    }),
    exit_code: Type.Optional(Type.Integer()),
    reason: Type.Optional(Type.String()),
    output: Type.String(),
    truncated: Type.Optional(Type.Boolean()),
    full_output_error: Type.Optional(Type.String()),
    full_output_path: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

const parameters = Type.Object(
  {
    processId: Type.String({ minLength: 1 }),
    wait: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

/** Waiting does not start a second command. */
export const resultSpec = {
  name: "process_result",
  label: "Process result",
  namespace: processNamespace,
  description,
  parameters,
  outputSchema,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  createExecute(session: Processes): ToolDefinition<typeof parameters>["execute"] {
    return async (_id, { processId, wait }) => processResult(await session.result(processId, wait));
  },
};
