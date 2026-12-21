import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { batchNamespace } from "../namespace.ts";
import { executeBatch } from "./execute.ts";
import { description } from "./guidance.ts";
import { parameters } from "./input.ts";
import type { BatchHistory } from "./status.ts";
import { batchSchema } from "./structured.ts";

/** Each nested call passes through the session's normal Bash authorization and hooks. */
export const bashBatchSpec = (history?: BatchHistory) =>
  ({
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
    execute: executeBatch(history),
  }) satisfies ToolDefinition<typeof parameters>;
