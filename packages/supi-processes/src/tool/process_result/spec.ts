import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { type Processes, resultStatuses } from "../../session.ts";
import { processNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { parseLines, readRange, selectLines } from "./lines.ts";
import { processResult } from "./result.ts";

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

const parameters = Type.Object(
  {
    processId: Type.String({ minLength: 1 }),
    wait: Type.Optional(Type.Boolean()),
    lines: Type.Optional(
      Type.Object(
        {
          last: Type.Optional(Type.Integer({ minimum: 0 })),
          from: Type.Optional(Type.Integer({ minimum: 1 })),
          to: Type.Optional(Type.Integer({ minimum: 1 })),
        },
        {
          additionalProperties: false,
          minProperties: 1,
          description: "last (0 for status only), or one-based from with optional inclusive to.",
        },
      ),
    ),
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
  createExecute(session: Processes): ToolDefinition<typeof parameters>["execute"] {
    // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
    return async (_id, { processId, wait, lines }, signal, update, ctx) => {
      const selection = parseLines(lines);
      const direction = selection && "from" in selection ? "head" : "tail";
      const view = await session.result(
        processId,
        wait,
        update &&
          ((snapshot) => update(processResult(selectLines(snapshot, selection), direction))),
      );
      if (
        view.truncated &&
        selection &&
        "from" in selection &&
        (!view.firstLine || selection.from < view.firstLine)
      ) {
        return processResult(await readRange(view, selection, ctx, signal), direction);
      }
      return processResult(selectLines(view, selection), direction);
    };
  },
};
