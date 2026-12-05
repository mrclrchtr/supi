import type { BuildSystemPromptOptions, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { UNTRUSTED_SUPI_PROJECT } from "@mrclrchtr/supi-core/config";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { setToolsActive } from "@mrclrchtr/supi-core/session";
import { loadContextConfig } from "../../config.ts";
import { CONTEXT_TOOL_NAMESPACE } from "../namespace.ts";
import { makeContextReportExecute } from "./execute.ts";
import { promptSnippet, toolDescription } from "./guidance.ts";
import { renderContextToolCall, renderContextToolResult } from "./render.ts";
import { CONTEXT_REPORT_TOOL_NAME, contextReportSpec } from "./spec.ts";

/** Register the context_report agent tool (inactive until `syncContextReportTool()` enables it). */
export function registerContextReportTool(
  pi: ExtensionAPI,
  getOptions: () => BuildSystemPromptOptions | undefined,
): void {
  declareToolOwner(contextReportSpec.name, "supi-context");
  pi.registerTool({
    ...contextReportSpec,
    namespace: CONTEXT_TOOL_NAMESPACE,
    description: toolDescription,
    promptSnippet,
    execute: makeContextReportExecute(pi, getOptions),
    renderCall: renderContextToolCall,
    renderResult: renderContextToolResult,
  });
}

/** Activate context_report only while the Context setting `agentToolEnabled` is on. */
export function syncContextReportTool(pi: ExtensionAPI, cwd: string, homeDir?: string): void {
  setToolsActive(pi, [CONTEXT_REPORT_TOOL_NAME], loadContextConfig(cwd, homeDir).agentToolEnabled, {
    owner: "supi-context",
    setting: {
      section: "context",
      key: "agentToolEnabled",
      cwd,
      homeDir,
      trust: UNTRUSTED_SUPI_PROJECT,
    },
  });
}
