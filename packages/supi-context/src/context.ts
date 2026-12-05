import type { BuildSystemPromptOptions, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { notifyIgnoredSupiProjectSettings } from "@mrclrchtr/supi-core/config";
import { analyzeContext } from "./analysis.ts";
import { type ContextReportEntryData, registerContextEntryRenderer } from "./entry-renderer.ts";
import { registerContextSettings } from "./settings-registration.ts";
import {
  registerContextReportTool,
  syncContextReportTool,
} from "./tool/context_report/register.ts";

export default function contextExtension(pi: ExtensionAPI) {
  let cachedOptions: BuildSystemPromptOptions | undefined;
  let commandRegistered = false;

  // Register settings synchronously during factory.
  registerContextSettings(pi);
  registerContextEntryRenderer(pi);

  pi.on("before_agent_start", async (event) => {
    cachedOptions = event.systemPromptOptions;
  });

  pi.on("session_start", async (_event, ctx) => {
    notifyIgnoredSupiProjectSettings(ctx);
    cachedOptions = undefined;
    syncContextReportTool(pi, ctx.cwd);
    if (ctx.mode !== "tui" || commandRegistered) return;

    commandRegistered = true;
    pi.registerCommand("supi-context", {
      description: "Show detailed context usage. Pass 'full' to show all guideline bullets.",
      handler: async (args, commandCtx) => {
        const mode = args.trim() === "full" ? "full" : "preview";
        // Before the first prompt after a start or reload, Pi's base options still know the
        // hidden declarations and per-tool rules.
        const analysis = analyzeContext(
          commandCtx,
          pi,
          cachedOptions ?? commandCtx.getSystemPromptOptions(),
        );
        pi.appendEntry<ContextReportEntryData>("supi-context", { mode, analysis });
      },
    });
  });

  // context_report stays registered; the `agentToolEnabled` setting toggles it live.
  registerContextReportTool(pi, () => cachedOptions);
}
