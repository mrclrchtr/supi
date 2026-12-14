/**
 * supi-prompt-suggestions Pi extension entrypoint.
 *
 * Registers settings and wires session event handlers to a
 * {@link SessionLifecycle} instance that owns the ghost editor,
 * status spinner, and suggestion generator lifecycle.
 *
 * @module
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { notifyIgnoredSupiProjectSettings } from "@mrclrchtr/supi-core/config";
import { registerInputFrameTarget } from "@mrclrchtr/supi-core/input";
import {
  isAgentRunChild,
  SIDE_RUN_END_EVENT,
  SIDE_RUN_START_EVENT,
} from "@mrclrchtr/supi-core/session";
import { registerPromptSuggestionsSettings } from "./config/settings.ts";
import { SuggestionGenerator } from "./generation/generator.ts";
import { SessionLifecycle } from "./session.ts";

export default function (pi: ExtensionAPI): void {
  // User-facing only: an Agent Run child that loads the session's extensions skips it.
  if (isAgentRunChild(pi)) return;
  const generator = new SuggestionGenerator();
  const session = new SessionLifecycle(generator);

  registerPromptSuggestionsSettings(pi, () => session.onSettingsChanged());
  registerInputFrameTarget(pi, (enabled) => session.setInputFrame(enabled));

  pi.on("session_start", (_event, ctx) => {
    notifyIgnoredSupiProjectSettings(ctx);
    session.onStart(ctx);
  });
  pi.on("agent_settled", (_event, ctx) => session.onAgentSettled(ctx));
  pi.on("agent_start", () => session.onAgentStart());
  pi.on("session_tree", (_event, ctx) => session.onTreeNavigated(ctx));
  pi.on("session_shutdown", () => session.onShutdown());
  pi.events.on(SIDE_RUN_START_EVENT, () => session.onSideRunStart());
  pi.events.on(SIDE_RUN_END_EVENT, () => session.onSideRunEnd());
}
