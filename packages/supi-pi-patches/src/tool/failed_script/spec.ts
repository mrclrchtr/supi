import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readOnlyAnnotations, recoveryNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { failedSource, sourceSchema } from "./result.ts";

const parameters = Type.Object(
  { toolCallId: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);

/** Read-only source lookup. No new script log or evaluation. */
export const failedScriptSpec = {
  name: "failed_script",
  label: "Recover failed script",
  exposure: "codemode",
  description,
  namespace: recoveryNamespace,
  annotations: readOnlyAnnotations,
  parameters,
  outputSchema: sourceSchema,
  // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
  async execute(_id, { toolCallId }, _signal, _update, ctx) {
    return failedSource(ctx.sessionManager.getBranch(), toolCallId);
  },
} satisfies ToolDefinition<typeof parameters>;
