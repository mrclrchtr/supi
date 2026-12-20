import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { Processes } from "../../session.ts";
import { processNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { outputSchema, processResult } from "./result.ts";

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
