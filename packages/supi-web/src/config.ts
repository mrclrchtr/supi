import {
  defineSupiConfigSection,
  loadSupiConfig,
  type SupiProjectTrust,
} from "@mrclrchtr/supi-core/config";

/** Configuration section owned by the Web extension. */
export const WEB_CONFIG_SECTION = "web";

/** Persisted key for the Web Search tool. */
export const WEB_SEARCH_ENABLED_KEY = "webSearchEnabled";

/** Persisted opt-in for external Firecrawl retrieval. */
export const FIRECRAWL_ENABLED_KEY = "firecrawlEnabled";

/** Web extension configuration. */
export interface WebConfig extends Record<string, unknown> {
  /** Enable the web_search tool. */
  webSearchEnabled: boolean;
  /** Allow explicitly selected Firecrawl fetches; ordinary calls still fetch directly. */
  firecrawlEnabled: boolean;
}

/** Default Web extension configuration. */
export const WEB_DEFAULTS: WebConfig = {
  webSearchEnabled: true,
  firecrawlEnabled: false,
};

/**
 * The `web` section. An untrusted project may only turn Web Search off; Firecrawl shares URLs
 * with a third party and may consume credits, so it needs project trust.
 */
export const WEB_CONFIG = defineSupiConfigSection({
  section: WEB_CONFIG_SECTION,
  defaults: WEB_DEFAULTS,
  trustExemptKeys: [],
  disableOnlyKeys: [WEB_SEARCH_ENABLED_KEY],
});

/** Load the merged Web extension configuration. */
export function loadWebConfig(cwd: string, trust: SupiProjectTrust, homeDir?: string): WebConfig {
  const raw = loadSupiConfig(WEB_CONFIG, cwd, trust, { homeDir });
  return {
    webSearchEnabled:
      typeof raw.webSearchEnabled === "boolean"
        ? raw.webSearchEnabled
        : WEB_DEFAULTS.webSearchEnabled,
    firecrawlEnabled:
      typeof raw.firecrawlEnabled === "boolean"
        ? raw.firecrawlEnabled
        : WEB_DEFAULTS.firecrawlEnabled,
  };
}
