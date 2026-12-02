import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerBashHints } from "./bash-hints.ts";
import { registerCodemodeDirectTools } from "./codemode-direct-tools.ts";
import { registerJevGuidance } from "./jev-guidance.ts";
import { registerLongLineLimit } from "./long-lines.ts";
import { registerShellHints } from "./shell-hints.ts";

/**
 * Register every Pi patch: prompt rules that correct recurring model mistakes with Pi's built-in
 * tools, Jev guidance and the names of model-only tools while Pi's codemode is selected, and the limit for long lines in bash
 * results. Each patch is idempotent, so
 * several registrations in one session are harmless. Usable directly as a child-session extension
 * factory.
 */
export function registerPiPatches(pi: ExtensionAPI): void {
  registerShellHints(pi);
  registerJevGuidance(pi);
  registerCodemodeDirectTools(pi);
  registerBashHints(pi);
  registerLongLineLimit(pi);
}
