/**
 * Config types and defaults for supi-prompt-suggestions.
 *
 * @module
 */

import { defineSupiConfigSection } from "@mrclrchtr/supi-core/config";

export interface PromptSuggestionsConfig extends Record<string, unknown> {
  /** The suggestion model in `provider/model-id` format, or `"disabled"`. */
  model: string;
  /** Show a rounded frame and π prompt in the main editor. Off by default. */
  inputFrame?: boolean;
}

export const DEFAULTS: PromptSuggestionsConfig = {
  model: "disabled",
  inputFrame: false,
};

export const CONFIG_SECTION = "promptSuggestions";

/** The `promptSuggestions` section; the model sends requests and adds cost, so it needs trust. */
export const PROMPT_SUGGESTIONS_CONFIG = defineSupiConfigSection({
  section: CONFIG_SECTION,
  defaults: DEFAULTS,
  trustExemptKeys: ["inputFrame"],
});
