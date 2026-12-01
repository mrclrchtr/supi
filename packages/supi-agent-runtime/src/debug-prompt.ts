import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isDebugRegistryEnabled, recordDebugEvent } from "@mrclrchtr/supi-core/debug";

/** Debug category of the event that carries an Agent Run's system prompt. */
export const AGENT_RUN_PROMPT_DEBUG_CATEGORY = "agent-run-prompt";

/**
 * Child-session extension factory that records the system prompt each Agent Run turn starts
 * with, after every `before_agent_start` handler changed it, so a child's tool rules and
 * sections can be checked directly. Level `debug`; the prompt is raw data only, so persisted
 * events keep just its length.
 */
export function registerPromptDebug(pi: ExtensionAPI): void {
  pi.on("agent_start", (_event, ctx) => {
    if (!isDebugRegistryEnabled()) return;
    const systemPrompt = ctx.getSystemPrompt();
    recordDebugEvent({
      source: "supi-agent-runtime",
      level: "debug",
      category: AGENT_RUN_PROMPT_DEBUG_CATEGORY,
      message: "Agent Run system prompt",
      cwd: ctx.cwd,
      data: { chars: systemPrompt.length },
      rawData: { systemPrompt },
    });
  });
}
