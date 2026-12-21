import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { isAgentRunChild } from "@mrclrchtr/supi-core/session";
import codemodeCompact from "./codemode-compact.ts";
import { bashBatchSpec } from "./tool/bash_batch/spec.ts";

/** Register in sessions that discover this extension, including ambient Agent Runs. */
export default function extension(pi: ExtensionAPI) {
  declareToolOwner(bashBatchSpec.name, "supi-codemode");
  pi.registerTool(bashBatchSpec);
  if (!isAgentRunChild(pi)) codemodeCompact(pi);
}
