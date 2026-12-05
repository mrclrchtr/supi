import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import {
  defineSupiConfigSection,
  loadSupiConfig,
  type SupiProjectTrust,
} from "@mrclrchtr/supi-core/config";

/** The persisted SuPi configuration section owned by this package. */
export const CONSULTING_CONFIG_SECTION = "consulting";

/** Configuration for Consulting availability and the consulting_run tool. */
export interface ConsultingConfig extends Record<string, unknown> {
  /** Enable agent availability discovery and the consulting_run tool. */
  agentToolEnabled: boolean;
  /** Absolute directories the agent can read and write with either Workspace Access selection. */
  additionalDirectories: readonly string[];
}

/** Default Consulting configuration. */
export const CONSULTING_DEFAULTS: ConsultingConfig = Object.freeze({
  agentToolEnabled: true,
  additionalDirectories: Object.freeze([]),
});

/**
 * The `consulting` section. An untrusted project may only turn the tool off; additional
 * directories grant the external agent file access and need project trust.
 */
export const CONSULTING_CONFIG = defineSupiConfigSection({
  section: CONSULTING_CONFIG_SECTION,
  defaults: CONSULTING_DEFAULTS,
  trustExemptKeys: [],
  disableOnlyKeys: ["agentToolEnabled"],
});

/** Load scoped configuration; untrusted projects cannot grant external directory access. */
export function loadConsultingConfig(
  cwd: string,
  trust: SupiProjectTrust,
  homeDir?: string,
): ConsultingConfig {
  const raw = loadSupiConfig(CONSULTING_CONFIG, cwd, trust, { homeDir });
  return {
    agentToolEnabled:
      typeof raw.agentToolEnabled === "boolean"
        ? raw.agentToolEnabled
        : CONSULTING_DEFAULTS.agentToolEnabled,
    additionalDirectories: validateAdditionalDirectories(raw.additionalDirectories),
  };
}

/** Validate directory-list syntax before persistence or execution; paths are literal, not globs. */
export function validateAdditionalDirectories(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.some((path) => typeof path !== "string" || !isAbsolute(path) || path.includes("\0"))
  ) {
    throw new Error("consulting.additionalDirectories must be a list of absolute directory paths.");
  }
  return [...new Set(value)];
}

/** Resolve current scoped grants for each run, following directory aliases and failing before process work. */
export async function resolveAdditionalDirectories(
  cwd: string,
  trust: SupiProjectTrust,
  homeDir?: string,
): Promise<string[]> {
  const config = loadConsultingConfig(cwd, trust, homeDir);
  const directories = await Promise.all(
    config.additionalDirectories.map(async (path) => {
      try {
        const canonical = await realpath(path);
        if (!(await stat(canonical)).isDirectory()) throw new Error("Not a directory.");
        await access(canonical, constants.R_OK | constants.X_OK);
        return canonical;
      } catch (error) {
        throw new Error(
          `Consulting additional directory is missing, inaccessible, or not a directory: ${path}`,
          { cause: error },
        );
      }
    }),
  );
  return [...new Set(directories)];
}
