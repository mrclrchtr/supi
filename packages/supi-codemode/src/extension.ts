import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { isAgentRunChild } from "@mrclrchtr/supi-core/session";
import codemodeCompact from "./codemode-compact.ts";
import { bashBatchSpec, executeBatch } from "./tool/bash_batch/spec.ts";
import { BatchHistory } from "./tool/bash_batch/status.ts";

/** Register in sessions that discover this extension, including ambient Agent Runs. */
export default function extension(pi: ExtensionAPI) {
  const history = isAgentRunChild(pi) ? undefined : new BatchHistory();
  declareToolOwner(bashBatchSpec.name, "supi-codemode");
  pi.registerTool({ ...bashBatchSpec, execute: executeBatch(history) });
  if (history) {
    pi.on("session_shutdown", () => history.clear());
    codemodeCompact(pi, history);
  }
}
