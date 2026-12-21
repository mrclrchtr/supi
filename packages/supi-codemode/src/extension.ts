import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { isAgentRunChild } from "@mrclrchtr/supi-core/session";
import codemodeCompact from "./codemode-compact.ts";
import { bashBatchSpec } from "./tool/bash_batch/spec.ts";

import { BatchHistory } from "./tool/bash_batch/status.ts";

/** Register in sessions that discover this extension, including ambient Agent Runs. */
export default function extension(pi: ExtensionAPI) {
  const history = isAgentRunChild(pi) ? undefined : new BatchHistory();
  const spec = bashBatchSpec(history);
  declareToolOwner(spec.name, "supi-codemode");
  pi.registerTool(spec);
  if (history) {
    pi.on("session_shutdown", () => history.clear());
    codemodeCompact(pi, history);
  }
}
