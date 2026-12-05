/** SuPi Web extension entry point for fetch and optional Web Search. */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { notifyIgnoredSupiProjectSettings, supiProjectTrust } from "@mrclrchtr/supi-core/config";
import { loadWebConfig } from "./config.ts";
import { registerWebSettings } from "./settings-registration.ts";
import { registerWebFetchMdTool } from "./tool/web_fetch_md/register.ts";
import { hasBxApiKey, isBxAvailable } from "./tool/web_search/bx.ts";
import { registerWebSearchTool, syncWebSearchTool } from "./tool/web_search/register.ts";

/** Register web tools; the Web Search setting and bx availability toggle web_search live. */
export default function webExtension(pi: ExtensionAPI): void {
  registerWebSettings(pi);
  registerWebFetchMdTool(pi);
  registerWebSearchTool(pi, { defaultActive: false });

  pi.on("session_start", async (_event, ctx) => {
    notifyIgnoredSupiProjectSettings(ctx);
    const trust = supiProjectTrust(ctx);
    syncWebSearchTool(pi, ctx.cwd, trust);
    if (!loadWebConfig(ctx.cwd, trust).webSearchEnabled) return;

    if (!isBxAvailable()) {
      ctx.ui.notify(
        "Web Search is enabled, but bx is not available on PATH. web_search is unavailable until bx is available.",
        "warning",
      );
      return;
    }

    // Stay active without a key: bx rereads its config per call, so a later
    // `bx config set-key` takes effect without /reload.
    if ((await hasBxApiKey(ctx.cwd)) === false) {
      ctx.ui.notify(
        "Web Search is enabled, but bx has no Brave API key. Run `bx config set-key` or set BRAVE_SEARCH_API_KEY in the environment that starts Pi.",
        "warning",
      );
    }
  });
}
