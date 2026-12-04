// supi-core config domain — config loading.
export type {
  AutomaticExclusionOptions,
  LoadSupiConfigOptions,
  SupiConfigLocation,
  SupiConfigOptions,
  SupiConfigValueScope,
} from "./config/config.ts";
export {
  getSupiConfigPath,
  loadAutomaticExclusionPatterns,
  loadSupiConfig,
  loadSupiConfigForScope,
  loadSupiConfigSectionForScope,
  readJsonFile,
  removeSupiConfigKey,
  replaceSupiConfigSection,
  resolveSupiConfigValueScope,
  writeSupiConfig,
} from "./config/config.ts";
export { isSupiProjectConfigTrusted } from "./config/project-trust.ts";
