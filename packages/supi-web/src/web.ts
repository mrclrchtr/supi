/** SuPi Web extension entry point for fetch and optional Web Search. */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { notifyIgnoredSupiProjectSettings, supiProjectTrust } from "@mrclrchtr/supi-core/config";
import { registerWebSettings } from "./settings-registration.ts";
import { registerWebFetchMdTool } from "./tool/web_fetch_md/register.ts";
import { registerWebSearchTool, syncWebSearchTool } from "./tool/web_search/register.ts";

/** Register web tools; the Web Search setting and provider availability toggle web_search live. */
export default function webExtension(pi: ExtensionAPI): void {
  registerWebSettings(pi);
  registerWebFetchMdTool(pi);
  registerWebSearchTool(pi, { defaultActive: false });

  pi.on("session_start", async (_event, ctx) => {
    notifyIgnoredSupiProjectSettings(ctx);
    const trust = supiProjectTrust(ctx);
    const warning = await syncWebSearchTool(pi, ctx.cwd, trust);
    if (warning) ctx.ui.notify(warning, "warning");
  });
}
