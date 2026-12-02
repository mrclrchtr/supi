import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadWebConfig } from "../../config.ts";
import { WEB_TOOL_NAMESPACE } from "../namespace.ts";
import { isBxAvailable } from "./bx.ts";
import { promptGuidelines, promptSnippet, toolDescription } from "./guidance.ts";
import { renderWebSearchCall, renderWebSearchResult } from "./render.ts";
import { WEB_SEARCH_TOOL_NAME, webSearchSpec } from "./spec.ts";

/**
 * Register the web_search tool. The containing session passes `defaultActive: false`
 * and lets `syncWebSearchTool()` decide; child sessions register it active.
 */
export function registerWebSearchTool(
  pi: ExtensionAPI,
  options: { defaultActive?: boolean } = {},
): void {
  pi.registerTool({
    ...webSearchSpec,
    ...(options.defaultActive === undefined ? {} : { defaultActive: options.defaultActive }),
    namespace: WEB_TOOL_NAMESPACE,
    description: toolDescription,
    promptSnippet,
    promptGuidelines: [...promptGuidelines],
    renderCall: renderWebSearchCall,
    renderResult: renderWebSearchResult,
  });
}

/** Activate web_search only while the Web Search setting is on and bx is on PATH. */
export function syncWebSearchTool(pi: ExtensionAPI, cwd: string, homeDir?: string): void {
  const active = pi.getActiveTools();
  const enabled = loadWebConfig(cwd, homeDir).webSearchEnabled && isBxAvailable();
  const next = enabled
    ? [...new Set([...active, WEB_SEARCH_TOOL_NAME])]
    : active.filter((name) => name !== WEB_SEARCH_TOOL_NAME);
  if (next.length !== active.length) pi.setActiveTools(next);
}
