// supi-core config domain — config loading.
export type {
  AutomaticExclusionOptions,
  SupiConfigLocation,
  SupiConfigOptions,
  SupiConfigScopeReadOptions,
  SupiConfigValueScope,
} from "./config/config.ts";
export {
  getSupiConfigPath,
  loadAutomaticExclusionPatterns,
  loadSupiConfig,
  loadSupiConfigSectionForScope,
  readJsonFile,
  readStoredSupiConfigSection,
  removeSupiConfigKey,
  replaceSupiConfigSection,
  resolveSupiConfigValueScope,
  writeSupiConfig,
} from "./config/config.ts";
export {
  findIgnoredSupiProjectSettings,
  formatIgnoredSupiProjectSettingsNote,
  notifyIgnoredSupiProjectSettings,
} from "./config/ignored-notice.ts";
export type { SupiProjectTrust, SupiProjectTrustOptions } from "./config/project-trust.ts";
export {
  fixedSupiProjectTrust,
  isSupiProjectConfigTrusted,
  supiProjectTrust,
  supiProjectTrustFor,
  supiProjectTrustOf,
  UNTRUSTED_SUPI_PROJECT,
} from "./config/project-trust.ts";
export type {
  SupiConfigSection,
  SupiConfigSectionDefinition,
  SupiProjectTrustPolicy,
} from "./config/sections.ts";
export { declareSupiProjectResource, defineSupiConfigSection } from "./config/sections.ts";
