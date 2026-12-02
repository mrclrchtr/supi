import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { WEB_TOOL_NAMESPACE } from "../namespace.ts";
import { promptGuidelines, promptSnippet, toolDescription } from "./guidance.ts";
import { renderFetchCall, renderFetchResult } from "./render.ts";
import { webDocsFetchSpec } from "./spec.ts";

/** Register the web_docs_fetch tool. */
export function registerWebDocsFetchTool(pi: ExtensionAPI): void {
  declareToolOwner(webDocsFetchSpec.name, "supi-web");
  pi.registerTool({
    ...webDocsFetchSpec,
    namespace: WEB_TOOL_NAMESPACE,
    description: toolDescription,
    promptSnippet,
    promptGuidelines: [...promptGuidelines],
    renderCall: renderFetchCall,
    renderResult: renderFetchResult,
  });
}
