import {
  defineSupiConfigSection,
  loadSupiConfig,
  type SupiProjectTrust,
} from "@mrclrchtr/supi-core/config";

/** Configuration section owned by the Web extension. */
export const WEB_CONFIG_SECTION = "web";

/** Persisted key for the Web Search tool. */
export const WEB_SEARCH_ENABLED_KEY = "webSearchEnabled";

/** Choices shared by config validation and the Web settings picker. */
export const WEB_SEARCH_PROVIDERS = ["brave", "exa"] as const;

/** Search provider chosen by the user or a trusted project. */
export const WEB_SEARCH_PROVIDER_KEY = "webSearchProvider";

/** Persisted opt-in for external Firecrawl retrieval. */
export const FIRECRAWL_ENABLED_KEY = "firecrawlEnabled";

/** Web extension configuration. */
export interface WebConfig extends Record<string, unknown> {
  /** Enable the web_search tool. */
  webSearchEnabled: boolean;
  /** Only this provider receives search queries. */
  webSearchProvider: (typeof WEB_SEARCH_PROVIDERS)[number];
  /** Allow explicitly selected Firecrawl fetches; ordinary calls still fetch directly. */
  firecrawlEnabled: boolean;
}

/** Default Web extension configuration. */
export const WEB_DEFAULTS: WebConfig = {
  webSearchEnabled: true,
  webSearchProvider: "brave",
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
    webSearchProvider:
      WEB_SEARCH_PROVIDERS.find((provider) => provider === raw.webSearchProvider) ??
      WEB_DEFAULTS.webSearchProvider,
    firecrawlEnabled:
      typeof raw.firecrawlEnabled === "boolean"
        ? raw.firecrawlEnabled
        : WEB_DEFAULTS.firecrawlEnabled,
  };
}
