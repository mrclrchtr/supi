// Bash Timeout — inject default timeouts on bash tool calls.
//
// Pi's bash tool has no default timeout, so a single hung command (a test stuck
// in a loop, `find /` over a huge filesystem) blocks the session indefinitely.
// The shared guard in supi-core injects the configured default (600s) when a
// call sets none and records Debug events when a timeout fires; Agent Runs
// register the same guard. This extension adds the /supi-settings entry.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerBashTimeoutGuard } from "@mrclrchtr/supi-core/bash-timeout";
import { registerBashTimeoutSettings } from "./bash-timeout-settings.ts";

export default function bashTimeout(pi: ExtensionAPI) {
  registerBashTimeoutSettings(pi);
  registerBashTimeoutGuard(pi, { origin: "session" });
}
