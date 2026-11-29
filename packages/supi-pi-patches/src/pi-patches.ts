import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerBashHints } from "./bash-hints.ts";
import { registerFileToolRules } from "./file-tool-rules.ts";
import { registerShellHints } from "./shell-hints.ts";

/**
 * Register every Pi patch: prompt rules that correct recurring model mistakes with Pi's built-in
 * tools. Each patch is idempotent, so several registrations in one session are harmless. Usable
 * directly as a child-session extension factory.
 */
export function registerPiPatches(pi: ExtensionAPI): void {
  registerShellHints(pi);
  registerFileToolRules(pi);
  // After the file tool rules, which come first in the rules of bash.
  registerBashHints(pi);
}
