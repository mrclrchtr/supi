import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isAgentRunChild } from "@mrclrchtr/supi-core/session";
import { openSettingsOverlay } from "./ui/settings-ui.ts";

const baseDir = dirname(dirname(fileURLToPath(import.meta.url)));

export default function (pi: ExtensionAPI): void {
  // User-facing only: an Agent Run child that loads the session's extensions skips it.
  if (isAgentRunChild(pi)) return;
  pi.registerCommand("supi-settings", {
    description: "Manage SuPi extension settings",
    handler: async (_args, ctx) => openSettingsOverlay(pi, ctx),
  });

  pi.on("resources_discover", () => ({
    skillPaths: [join(baseDir, "skills")],
  }));
}
