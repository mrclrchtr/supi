/**
 * Settings registration for supi-prompt-suggestions.
 *
 * Registers the suggestion model picker and optional input frame.
 *
 * @module
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  defineConfigSettings,
  registerSettings,
  type SettingsPersistedChange,
} from "@mrclrchtr/supi-core/settings";
import { CONFIG_SECTION, DEFAULTS } from "./config.ts";

/** Register the prompt-suggestions settings section. */
export function registerPromptSuggestionsSettings(
  pi: ExtensionAPI,
  afterPersist?: (change: SettingsPersistedChange) => void,
): void {
  registerSettings(
    pi,
    defineConfigSettings({
      id: "promptSuggestions",
      label: "Prompt suggestions",
      section: CONFIG_SECTION,
      defaults: DEFAULTS,
      fields: [
        {
          kind: "modelPicker" as const,
          key: "model",
          label: "Suggestion model",
          description: "Model used for ghost-text suggestions. Select 'disabled' to turn off.",
        },
        {
          kind: "boolean",
          key: "inputFrame",
          label: "Input frame",
          description: "Show a rounded frame and colored π prompt, even with suggestions disabled.",
        },
      ],
      afterPersist,
    }),
  );
}
