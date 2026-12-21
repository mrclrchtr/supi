import { Type } from "typebox";
import { Value } from "typebox/value";
import { resultStatuses } from "../../session.ts";
import { processNamespace } from "../namespace.ts";
import { createExecute } from "./execute.ts";
import { description } from "./guidance.ts";
import { parameters } from "./input.ts";

const outputSchema = Type.Object(
  {
    processId: Type.String(),
    status: Type.String({ enum: resultStatuses }),
    exit_code: Type.Optional(Type.Integer()),
    reason: Type.Optional(Type.String()),
    output: Type.String(),
    truncated: Type.Optional(Type.Boolean()),
    output_notice: Type.Optional(Type.String()),
    full_output_error: Type.Optional(Type.String()),
    full_output_path: Type.Optional(Type.String()),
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
  prepareArguments(args: unknown) {
    // Pi's integer coercion would silently turn a fractional selection into a different page.
    if (!Value.Check(parameters, args)) throw new Error("Invalid process_result arguments");
    return args;
  },
  reachesTools: () => ["read"],
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  createExecute,
};
