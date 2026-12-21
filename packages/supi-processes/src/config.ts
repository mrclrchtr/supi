import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import {
  defineSupiConfigSection,
  loadSupiConfigSectionForScope,
  supiProjectTrust,
} from "@mrclrchtr/supi-core/config";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";

const { section, defaults } = defineSupiConfigSection({
  section: "processes",
  defaults: { maxConcurrentProcesses: 8 },
  trustExemptKeys: [],
});

/** Read at admission so lowering the limit never interrupts an existing command. */
export function processLimit(ctx: ExtensionToolContext): number {
  const { cwd } = ctx;
  for (const options of [
    { scope: "project", trust: supiProjectTrust(ctx) },
    { scope: "global" },
  ] as const) {
    const limit = loadSupiConfigSectionForScope(section, cwd, options)?.maxConcurrentProcesses;
    if (typeof limit === "number" && Number.isSafeInteger(limit) && limit > 0) return limit;
  }
  return defaults.maxConcurrentProcesses;
}

/** Contribute the session's live background command limit. */
export function registerProcessSettings(pi: ExtensionAPI): void {
  registerSettings(
    pi,
    defineConfigSettings({
      id: section,
      label: "Processes",
      section,
      defaults,
      fields: [
        {
          kind: "number",
          key: "maxConcurrentProcesses",
          label: "Concurrent processes",
          description:
            "Maximum active background commands per session, including starts and stops.",
        },
      ],
    }),
  );
}
