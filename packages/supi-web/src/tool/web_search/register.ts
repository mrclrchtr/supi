import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { SupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { setToolsActive } from "@mrclrchtr/supi-core/session";
import {
  loadWebConfig,
  WEB_CONFIG_SECTION,
  WEB_SEARCH_ENABLED_KEY,
  WEB_SEARCH_PROVIDER_KEY,
} from "../../config.ts";
import { WEB_TOOL_NAMESPACE } from "../namespace.ts";
import { hasBxApiKey, isBxAvailable } from "./bx.ts";
import { createWebSearchExecute } from "./execute.ts";
import { promptGuidelines, promptSnippet, toolDescription } from "./guidance.ts";
import { renderWebSearchCall, renderWebSearchResult } from "./render.ts";
import { WEB_SEARCH_TOOL_NAME, webSearchSpec } from "./spec.ts";

/**
 * Register the web_search tool. The containing session passes `defaultActive: false`
 * and lets `syncWebSearchTool()` decide; child sessions register it active.
 */
export function registerWebSearchTool(
  pi: ExtensionAPI,
  options: { defaultActive?: boolean; configCwd?: string } = {},
): void {
  declareToolOwner(webSearchSpec.name, "supi-web");
  pi.registerTool({
    ...webSearchSpec,
    ...(options.defaultActive === undefined ? {} : { defaultActive: options.defaultActive }),
    namespace: WEB_TOOL_NAMESPACE,
    ...(options.configCwd ? { execute: createWebSearchExecute(options.configCwd) } : {}),
    description: toolDescription,
    promptSnippet,
    promptGuidelines: [...promptGuidelines],
    renderCall: renderWebSearchCall,
    renderResult: renderWebSearchResult,
  });
}

/** Sync activation and report missing prerequisites for the selected provider only. */
export async function syncWebSearchTool(
  pi: ExtensionAPI,
  cwd: string,
  trust: SupiProjectTrust,
  { homeDir, checkBxKey = true }: { homeDir?: string | undefined; checkBxKey?: boolean } = {},
): Promise<string | undefined> {
  const { webSearchEnabled, webSearchProvider } = loadWebConfig(cwd, trust, homeDir);
  const exa = webSearchProvider === "exa";
  const active =
    webSearchEnabled && (exa ? Boolean(process.env.EXA_API_KEY?.trim()) : isBxAvailable());
  const setting = (key: string) => ({
    owner: "supi-web",
    setting: { section: WEB_CONFIG_SECTION, key, cwd, homeDir, trust },
  });
  const enabled = setting(WEB_SEARCH_ENABLED_KEY);
  setToolsActive(
    pi,
    [WEB_SEARCH_TOOL_NAME],
    active,
    webSearchEnabled ? [enabled, setting(WEB_SEARCH_PROVIDER_KEY)] : enabled,
  );
  if (!webSearchEnabled) return;
  if (!active) {
    return exa
      ? "Web Search is enabled, but EXA_API_KEY is missing. Export it before starting Pi."
      : "Web Search is enabled, but bx is not available on PATH. Install bx, then run /reload to activate web_search.";
  }
  // bx rereads its credentials per call, so a missing key only warns.
  if (!exa && checkBxKey && (await hasBxApiKey(cwd)) === false) {
    return "Web Search is enabled, but bx has no Brave API key. Run `bx config set-key` or set BRAVE_SEARCH_API_KEY in the environment that starts Pi.";
  }
  return undefined;
}
