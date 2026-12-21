import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { type Processes, resultStatuses } from "../../session.ts";
import { processNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { listResult } from "./result.ts";

const parameters = Type.Object({}, { additionalProperties: false });
const entry = Type.Object(
  {
    processId: Type.String(),
    label: Type.String(),
    elapsedMs: Type.Integer({ minimum: 0 }),
    status: Type.String({ enum: resultStatuses }),
    exit_code: Type.Optional(Type.Integer()),
  },
  { additionalProperties: false },
);

/** Recover handles without reading their output. */
export const listSpec = {
  name: "process_list",
  label: "List processes",
  namespace: processNamespace,
  description,
  parameters,
  outputSchema: Type.Object({ processes: Type.Array(entry) }, { additionalProperties: false }),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  createExecute(session: Processes): ToolDefinition<typeof parameters>["execute"] {
    return async () => listResult(session.list());
  },
};
