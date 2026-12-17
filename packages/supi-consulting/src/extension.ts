import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { notifyIgnoredSupiProjectSettings } from "@mrclrchtr/supi-core/config";
import { reportStartupWork } from "@mrclrchtr/supi-core/session";
import { createAntigravityAdapter } from "./agents/antigravity/adapter.ts";
import { ConsultingRuntime } from "./runtime.ts";
import { registerConsultingSettings } from "./settings.ts";

/** Register the opt-in Consulting extension with its Antigravity adapter. */
export default function consultingExtension(pi: ExtensionAPI): void {
  const runtime = new ConsultingRuntime({
    pi,
    adapter: createAntigravityAdapter(),
  });
  registerConsultingSettings(pi, runtime);

  pi.on("session_start", (_event, ctx) => {
    notifyIgnoredSupiProjectSettings(ctx);
    runtime.rebuildHandles(ctx.sessionManager.getBranch());
    // An Agent Run that loads this extension waits for the check, so it gets `consulting_run`.
    reportStartupWork(pi.events, {
      source: "supi-consulting",
      done: runtime.startRefresh(ctx.cwd, ctx),
    });
  });

  pi.on("session_tree", (_event, ctx) => {
    runtime.rebuildHandles(ctx.sessionManager.getBranch());
  });

  pi.on("session_shutdown", async () => {
    await runtime.shutdown();
  });
}
