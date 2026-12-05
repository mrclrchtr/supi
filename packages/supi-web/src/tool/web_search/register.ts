import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { SupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { setToolsActive } from "@mrclrchtr/supi-core/session";
import { loadWebConfig, WEB_CONFIG_SECTION } from "../../config.ts";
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
  declareToolOwner(webSearchSpec.name, "supi-web");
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
export function syncWebSearchTool(
  pi: ExtensionAPI,
  cwd: string,
  trust: SupiProjectTrust,
  homeDir?: string,
): void {
  const enabled = loadWebConfig(cwd, trust, homeDir).webSearchEnabled && isBxAvailable();
  setToolsActive(pi, [WEB_SEARCH_TOOL_NAME], enabled, {
    owner: "supi-web",
    setting: { section: WEB_CONFIG_SECTION, key: "webSearchEnabled", cwd, homeDir, trust },
  });
}
