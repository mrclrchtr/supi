import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerBashHints } from "./bash-hints.ts";
import { registerCodemodeGuidance } from "./codemode-guidance.ts";
import { registerShellHints } from "./shell-hints.ts";

/**
 * Register every Pi patch: prompt rules that correct recurring model mistakes with Pi's built-in
 * tools, and codemode guidance while Pi's codemode is selected. Each patch is idempotent, so
 * several registrations in one session are harmless. Usable directly as a child-session extension
 * factory.
 */
export function registerPiPatches(pi: ExtensionAPI): void {
  registerShellHints(pi);
  registerCodemodeGuidance(pi);
  registerBashHints(pi);
}
