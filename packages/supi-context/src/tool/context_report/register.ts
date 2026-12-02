import type { BuildSystemPromptOptions, ExtensionAPI } from "@earendil-works/pi-coding-agent";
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
  const active = pi.getActiveTools();
  const enabled = loadContextConfig(cwd, homeDir).agentToolEnabled;
  const next = enabled
    ? [...new Set([...active, CONTEXT_REPORT_TOOL_NAME])]
    : active.filter((name) => name !== CONTEXT_REPORT_TOOL_NAME);
  if (next.length !== active.length) pi.setActiveTools(next);
}
