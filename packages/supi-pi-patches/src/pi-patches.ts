import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerBashHints } from "./bash-hints.ts";
import { registerCodemodeBashDiagnostics } from "./codemode-bash.ts";
import { registerJevGuidance } from "./jev-guidance.ts";
import { registerLongLineLimit } from "./long-lines.ts";
import { registerShellHints } from "./shell-hints.ts";
import { registerTruncatedWriteGuard } from "./truncated-write.ts";

/**
 * Register every Pi patch: prompt rules that correct recurring model mistakes with Pi's built-in
 * tools, Jev guidance while Pi's codemode is selected, Bash diagnostics for scripts,
 * the limit for long lines in bash results, and the guard against writing content built from a
 * shortened read. Each patch is idempotent, so several registrations in one session are harmless.
 * Usable directly as a child-session extension factory.
 */
export function registerPiPatches(pi: ExtensionAPI): void {
  registerShellHints(pi);
  registerJevGuidance(pi);
  registerCodemodeBashDiagnostics(pi);
  registerBashHints(pi);
  registerLongLineLimit(pi);
  registerTruncatedWriteGuard(pi);
}
