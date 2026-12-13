import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isAgentRunChild } from "@mrclrchtr/supi-core/session";
import { registerCodemodePreflight } from "./codemode-preflight.ts";
import { registerRecoveryHints } from "./codemode-recovery.ts";
import { registerPiPatches } from "./pi-patches.ts";
import { registerRecoveryTools } from "./tool/register.ts";

/** Keep the isolated child factory and ambient Agent Runs within their selected tool sets. */
export default function extension(pi: ExtensionAPI) {
  registerPiPatches(pi);
  if (isAgentRunChild(pi)) return;
  registerRecoveryTools(pi);
  registerRecoveryHints(pi);
  registerCodemodePreflight(pi);
}
