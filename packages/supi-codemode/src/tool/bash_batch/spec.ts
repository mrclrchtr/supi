import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { batchNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { parameters } from "./input.ts";
import { batchSchema } from "./structured.ts";

export { executeBatch } from "./execute.ts";

/** Static tool metadata. Registration binds execution to the session’s batch history. */
export const bashBatchSpec = {
  name: "bash_batch",
  label: "Bash batch",
  exposure: "codemode",
  namespace: batchNamespace,
  description,
  parameters,
  outputSchema: batchSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  reachesTools: () => ["bash"],
} satisfies Omit<ToolDefinition<typeof parameters>, "execute">;
