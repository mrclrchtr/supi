import {
  loadAutomaticExclusionPatterns,
  type SupiProjectTrust,
  supiProjectTrustFor,
} from "@mrclrchtr/supi-core/config";
import {
  createAutomaticLspPathPolicy,
  createDefaultAutomaticLspPathPolicy,
} from "@mrclrchtr/supi-lsp/api";
import { loadCodeIntelligenceConfig } from "./config.ts";

/** Caller-resolved rules for a disposable workspace. Never grants trust to executable settings. */
export interface InspectionConfig {
  readonly instructionFileNames: readonly string[];
  readonly exclude: readonly string[];
}

/** Read only the rules needed for this focus, unless the caller already resolved them. */
export function inspectionRules(options: {
  cwd: string;
  projectTrusted: boolean;
  inspectionConfig?: InspectionConfig;
}): InspectionConfig {
  if (options.inspectionConfig) return options.inspectionConfig;
  const trust = supiProjectTrustFor(options.cwd, options.projectTrusted);
  return {
    get instructionFileNames() {
      return loadCodeIntelligenceConfig(options.cwd, trust).instructionFileNames;
    },
    get exclude() {
      return loadAutomaticExclusionPatterns(options.cwd, { trust });
    },
  };
}

/** Apply caller exclusions to the inspected filesystem, including its repository ignore rules. */
export function inspectionPathPolicy(
  cwd: string,
  trust: SupiProjectTrust,
  exclude?: readonly string[],
) {
  return exclude
    ? createAutomaticLspPathPolicy(cwd, exclude)
    : createDefaultAutomaticLspPathPolicy(cwd, { trust });
}
