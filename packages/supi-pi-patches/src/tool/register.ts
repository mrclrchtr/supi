import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { failedScriptSpec } from "./failed_script/spec.ts";
import { readPageSpec } from "./read_page/spec.ts";

/** Register script helpers once per extension API. */
export function registerRecoveryTools(pi: ExtensionAPI) {
  declareToolOwner(readPageSpec.name, "supi-pi-patches");
  pi.registerTool(readPageSpec);
  declareToolOwner(failedScriptSpec.name, "supi-pi-patches");
  pi.registerTool(failedScriptSpec);
}
