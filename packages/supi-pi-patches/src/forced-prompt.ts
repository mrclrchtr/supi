import type { BuildSystemPromptOptions } from "@earendil-works/pi-coding-agent";
import { recordDebugEvent, truncateDebugIdentity } from "@mrclrchtr/supi-core/debug";

/**
 * Record a warning Debug event when an earlier `before_agent_start` handler forced the prompt
 * (returned `systemPrompt`) and the forced text lacks one of `rules`. Pi then sends the forced
 * text instead of the structured prompt, so a patch would be recorded in the transcript but never
 * reach the model. A handler that forces the prompt later in the chain is not detected.
 */
export function warnIfForcedPromptHides(
  options: Pick<BuildSystemPromptOptions, "forceSystemPrompt">,
  rules: readonly string[],
  event: { category: string; cwd: string; data: Record<string, unknown> },
): void {
  const forced = options.forceSystemPrompt;
  if (forced === undefined || rules.every((rule) => forced.includes(rule))) return;
  recordDebugEvent({
    source: "supi-pi-patches",
    level: "warning",
    category: event.category,
    message: "Prompt rules are hidden by a forced system prompt",
    cwd: truncateDebugIdentity(event.cwd),
    data: { ...event.data, forcedPromptLength: forced.length },
  });
}
