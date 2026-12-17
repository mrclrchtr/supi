import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { UNTRUSTED_SUPI_PROJECT } from "@mrclrchtr/supi-core/config";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { setToolsActive } from "@mrclrchtr/supi-core/session";
import { cacheForensicsToolSection, loadCacheForensicsConfig } from "../../cache/config.ts";
import { CACHE_TOOL_NAMESPACE } from "../cache-namespace.ts";
import { promptGuidelines, promptSnippet, toolDescription } from "./guidance.ts";
import { CACHE_FORENSICS_TOOL_NAME, cacheForensicsSpec } from "./spec.ts";

/** Register the cache_forensics agent tool (inactive until its setting is on). */
export function registerCacheForensicsTool(pi: ExtensionAPI): void {
  declareToolOwner(cacheForensicsSpec.name, "supi-debug");
  pi.registerTool({
    ...cacheForensicsSpec,
    namespace: CACHE_TOOL_NAMESPACE,
    description: toolDescription,
    promptSnippet,
    promptGuidelines,
  });
}

/** Activate cache_forensics only while the cache setting `agentToolEnabled` is on. */
export function syncCacheForensicsTool(pi: ExtensionAPI, cwd: string): void {
  const section = cacheForensicsToolSection(cwd);
  setToolsActive(pi, [CACHE_FORENSICS_TOOL_NAME], loadCacheForensicsConfig(cwd).agentToolEnabled, {
    owner: "supi-debug",
    setting: { section, key: "agentToolEnabled", cwd, trust: UNTRUSTED_SUPI_PROJECT },
  });
}
