import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  defineSupiConfigSection,
  loadSupiConfig,
  UNTRUSTED_SUPI_PROJECT,
} from "@mrclrchtr/supi-core/config";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";

/** Config section `block-menu` in SuPi config files. */
export interface BlockMenuConfig extends Record<string, unknown> {
  /** Show the Block Menu (`⋯`) on closed code blocks in fullscreen mode. */
  enabled: boolean;
}

export const BLOCK_MENU_DEFAULTS: BlockMenuConfig = { enabled: true };

/** The `block-menu` section; display settings apply without project trust. */
export const BLOCK_MENU_CONFIG = defineSupiConfigSection({
  section: "block-menu",
  defaults: BLOCK_MENU_DEFAULTS,
  trustExemptKeys: ["enabled"],
});

export function loadBlockMenuConfig(cwd: string, homeDir?: string): BlockMenuConfig {
  const raw = loadSupiConfig(BLOCK_MENU_CONFIG, cwd, UNTRUSTED_SUPI_PROJECT, { homeDir });
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : BLOCK_MENU_DEFAULTS.enabled,
  };
}

export function registerBlockMenuSettings(pi: ExtensionAPI, afterPersist: () => void): void {
  registerSettings(
    pi,
    defineConfigSettings({
      id: "block-menu",
      label: "Block Menu",
      section: "block-menu",
      defaults: BLOCK_MENU_DEFAULTS,
      fields: [
        {
          kind: "boolean",
          key: "enabled",
          label: "Enabled",
          description: "Show a ⋯ menu on code blocks in fullscreen mode to copy their content",
        },
      ],
      afterPersist,
    }),
  );
}
