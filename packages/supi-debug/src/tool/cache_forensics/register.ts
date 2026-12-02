import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadCacheForensicsConfig } from "../../cache/config.ts";
import { CACHE_TOOL_NAMESPACE } from "../cache-namespace.ts";
import { promptGuidelines, promptSnippet, toolDescription } from "./guidance.ts";
import { CACHE_FORENSICS_TOOL_NAME, cacheForensicsSpec } from "./spec.ts";

/** Register the cache_forensics agent tool (inactive until its setting is on). */
export function registerCacheForensicsTool(pi: ExtensionAPI): void {
  pi.registerTool({
    ...cacheForensicsSpec,
    namespace: CACHE_TOOL_NAMESPACE,
    description: toolDescription,
    promptSnippet,
    promptGuidelines,
  });
}

/** Activate cache_forensics only while the cache setting `agentToolEnabled` is on. */
export function syncCacheForensicsTool(pi: ExtensionAPI, cwd: string, homeDir?: string): void {
  const active = pi.getActiveTools();
  const enabled = loadCacheForensicsConfig(cwd, homeDir).agentToolEnabled;
  const next = enabled
    ? [...new Set([...active, CACHE_FORENSICS_TOOL_NAME])]
    : active.filter((name) => name !== CACHE_FORENSICS_TOOL_NAME);
  if (next.length !== active.length) pi.setActiveTools(next);
}
