// Configuration for supi-context.
//
// Config shape (in supi shared config, "context" section):
// {
//   "agentToolEnabled": false   // enable the context_report agent-callable tool
// }

import {
  defineSupiConfigSection,
  loadSupiConfig,
  UNTRUSTED_SUPI_PROJECT,
} from "@mrclrchtr/supi-core/config";

export interface ContextConfig extends Record<string, unknown> {
  /** Enable the context_report agent-callable tool. Default: false */
  agentToolEnabled: boolean;
}

export const CONTEXT_DEFAULTS: ContextConfig = {
  agentToolEnabled: false,
};

/** The `context` section; the local context_report tool applies without project trust. */
export const CONTEXT_CONFIG = defineSupiConfigSection({
  section: "context",
  defaults: CONTEXT_DEFAULTS,
  trustExemptKeys: ["agentToolEnabled"],
});

/** Load merged supi-context config for the given working directory. */
export function loadContextConfig(cwd: string, homeDir?: string): ContextConfig {
  return loadSupiConfig(CONTEXT_CONFIG, cwd, UNTRUSTED_SUPI_PROJECT, { homeDir });
}
