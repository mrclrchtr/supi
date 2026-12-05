import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { SupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { setToolsActive } from "@mrclrchtr/supi-core/session";
import { DEBUG_SECTION, loadDebugConfig } from "../../config.ts";
import { DEBUG_TOOL_NAMESPACE } from "../namespace.ts";
import { makeTuiRenderExecute } from "./execute.ts";
import { promptGuidelines, promptSnippet, toolDescription } from "./guidance.ts";
import { createToolRendererObserver } from "./observer.ts";
import { renderTuiRenderCall, renderTuiRenderResult } from "./render.ts";
import { TUI_RENDER_TOOL_NAME, tuiRenderSpec } from "./spec.ts";

/**
 * Register the tui_render tool (inactive) and the renderer observer it reads.
 *
 * The observer is always registered so renderers are known once the tool is enabled.
 */
export function registerTuiRenderTool(pi: ExtensionAPI): void {
  const observer = createToolRendererObserver();
  pi.registerToolRenderer(observer.resolver);
  declareToolOwner(tuiRenderSpec.name, "supi-debug");
  pi.registerTool({
    ...tuiRenderSpec,
    namespace: DEBUG_TOOL_NAMESPACE,
    description: toolDescription,
    promptSnippet,
    promptGuidelines,
    execute: makeTuiRenderExecute(pi, observer),
    renderCall: renderTuiRenderCall,
    renderResult: renderTuiRenderResult,
  });
}

/** Activate tui_render only while the Debug setting `tuiRenderTool` is on. */
export function syncTuiRenderTool(pi: ExtensionAPI, cwd: string, trust: SupiProjectTrust): void {
  setToolsActive(pi, [TUI_RENDER_TOOL_NAME], loadDebugConfig(cwd, trust).tuiRenderTool, {
    owner: "supi-debug",
    setting: { section: DEBUG_SECTION, key: "tuiRenderTool", cwd, trust },
  });
}
