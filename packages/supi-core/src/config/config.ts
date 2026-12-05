// Shared config system for SuPi extensions.
//
// Global config: ~/.pi/agent/supi/config.json
// Project config: .pi/supi/config.json (relative to cwd)
// Resolution: hardcoded defaults ← global ← project

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import type { SupiProjectTrust } from "./project-trust.ts";
import {
  appliesWithoutTrust,
  getSupiProjectTrustPolicy,
  type SupiConfigSection,
  type SupiProjectTrustPolicy,
} from "./sections.ts";

const GLOBAL_CONFIG_DIR = `${CONFIG_DIR_NAME}/agent/supi`;
const PROJECT_CONFIG_DIR = `${CONFIG_DIR_NAME}/supi`;
const CONFIG_FILE = "config.json";

function getGlobalConfigPath(homeDir?: string): string {
  return path.join(homeDir ?? os.homedir(), GLOBAL_CONFIG_DIR, CONFIG_FILE);
}

function getProjectConfigPath(cwd: string): string {
  return path.join(cwd, PROJECT_CONFIG_DIR, CONFIG_FILE);
}

/** Return the SuPi config file path for one scope. */
export function getSupiConfigPath(
  scope: "global" | "project",
  cwd: string,
  options?: SupiConfigOptions,
): string {
  return scope === "global" ? getGlobalConfigPath(options?.homeDir) : getProjectConfigPath(cwd);
}

export function readJsonFile(filePath: string): Record<string, unknown> | null {
  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf-8");
  } catch {
    // ENOENT or permission error — silent, file may not exist
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    // biome-ignore lint/suspicious/noConsole: deliberate config parse warning
    console.warn(`[supi-core] Failed to parse config file, ignoring: ${filePath}`);
    return null;
  }

  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }

  // biome-ignore lint/suspicious/noConsole: deliberate config parse warning
  console.warn(`[supi-core] Config file root is not an object, ignoring: ${filePath}`);
  return null;
}

function shallowMerge<T>(base: T, ...overrides: Array<Record<string, unknown> | null>): T {
  let result = { ...base };
  for (const override of overrides) {
    if (!override) continue;
    result = { ...result, ...override };
  }
  return result;
}

export interface SupiConfigOptions {
  homeDir?: string;
}

/** Options for reading the values of one scope that apply. */
export type SupiConfigScopeReadOptions = SupiConfigOptions &
  (
    | { scope: "global" }
    | {
        scope: "project";
        /** Trust of the project; without it only keys of the section's declared policy apply. */
        trust: SupiProjectTrust;
      }
  );

/** Options for loading automatic code-intelligence exclusions. */
export interface AutomaticExclusionOptions extends SupiConfigOptions {
  /** Trust of the project; decides whether project `lsp` values are checked. */
  trust: SupiProjectTrust;
}

/**
 * Load the one configured exclusion list shared by automatic LSP work and
 * broad AST searches.
 *
 * Project values replace global values. An explicit empty project list clears
 * the global list. The old `lsp.exclude` key is rejected in every applicable
 * scope so automatic work cannot start without its former protection.
 */
export function loadAutomaticExclusionPatterns(
  cwd: string,
  options: AutomaticExclusionOptions,
): readonly string[] {
  const globalCodeIntelligence = loadSupiConfigSectionForScope("code-intelligence", cwd, {
    scope: "global",
    homeDir: options.homeDir,
  });
  const projectCodeIntelligence = loadSupiConfigSectionForScope("code-intelligence", cwd, {
    scope: "project",
    trust: options.trust,
  });
  const globalLsp = loadSupiConfigSectionForScope("lsp", cwd, {
    scope: "global",
    homeDir: options.homeDir,
  });
  const projectLsp = loadSupiConfigSectionForScope("lsp", cwd, {
    scope: "project",
    trust: options.trust,
  });

  const legacyPath = findLegacyExclusionPath(cwd, options, globalLsp, projectLsp);
  if (legacyPath) {
    throw new Error(
      `Unsupported ${legacyPath.scope} configuration at ${legacyPath.path}: "lsp.exclude" was removed. Move its value to "code-intelligence.exclude". Automatic LSP and broad AST work did not start; reload after migration.`,
    );
  }

  const source = findExclusionSource(cwd, options, {
    globalCodeIntelligence,
    projectCodeIntelligence,
  });
  return validateExclusionSource(source);
}

interface ExclusionSource {
  value: unknown;
  path: string;
}

interface LegacyExclusionPath {
  scope: "global" | "project";
  path: string;
}

function findLegacyExclusionPath(
  cwd: string,
  options: AutomaticExclusionOptions,
  globalLsp: Record<string, unknown> | null,
  projectLsp: Record<string, unknown> | null,
): LegacyExclusionPath | null {
  if (globalLsp && Object.hasOwn(globalLsp, "exclude")) {
    return { scope: "global", path: getSupiConfigPath("global", cwd, options) };
  }
  if (projectLsp && Object.hasOwn(projectLsp, "exclude")) {
    return { scope: "project", path: getSupiConfigPath("project", cwd) };
  }
  return null;
}

function findExclusionSource(
  cwd: string,
  options: AutomaticExclusionOptions,
  sections: {
    globalCodeIntelligence: Record<string, unknown> | null;
    projectCodeIntelligence: Record<string, unknown> | null;
  },
): ExclusionSource | null {
  const { globalCodeIntelligence, projectCodeIntelligence } = sections;
  if (projectCodeIntelligence && Object.hasOwn(projectCodeIntelligence, "exclude")) {
    return { value: projectCodeIntelligence.exclude, path: getSupiConfigPath("project", cwd) };
  }
  if (globalCodeIntelligence && Object.hasOwn(globalCodeIntelligence, "exclude")) {
    return {
      value: globalCodeIntelligence.exclude,
      path: getSupiConfigPath("global", cwd, options),
    };
  }
  return null;
}

function validateExclusionSource(source: ExclusionSource | null): readonly string[] {
  if (!source) return Object.freeze([]);
  if (!Array.isArray(source.value) || !source.value.every((entry) => typeof entry === "string")) {
    throw new Error(
      `Invalid "code-intelligence.exclude" in ${source.path}: expected an array of gitignore-style strings. Automatic LSP and broad AST work did not start.`,
    );
  }
  return Object.freeze([...source.value]);
}

/**
 * Load and merge config for a declared section.
 *
 * Resolution order: defaults ← global ← project. Project keys outside the section's trust
 * policy apply only when `trust` is trusted; trust is resolved only when the project sets
 * such a key.
 */
export function loadSupiConfig<T extends object>(
  spec: SupiConfigSection<T>,
  cwd: string,
  trust: SupiProjectTrust,
  options?: SupiConfigOptions,
): T {
  const globalSection = extractSection(
    readJsonFile(getGlobalConfigPath(options?.homeDir)),
    spec.section,
  );
  const projectSection = applicableProjectValues(
    extractSection(readJsonFile(getProjectConfigPath(cwd)), spec.section),
    spec,
    trust,
  );
  return shallowMerge(spec.defaults, globalSection, projectSection);
}

/** Return the project values that apply under `trust`. */
function applicableProjectValues(
  values: Record<string, unknown> | null,
  policy: SupiProjectTrustPolicy,
  trust: SupiProjectTrust,
): Record<string, unknown> | null {
  if (!values) return null;
  const entries = Object.entries(values);
  const untrustedEntries = entries.filter(([key, value]) =>
    appliesWithoutTrust(policy, key, value),
  );
  if (untrustedEntries.length === entries.length || trust.trusted) return values;
  return Object.fromEntries(untrustedEntries);
}

/**
 * Load the values of one section and scope that apply. Without project trust, only project
 * keys allowed by the trust policy that the owning package declared with
 * `defineSupiConfigSection()` apply; none for an undeclared section.
 */
export function loadSupiConfigSectionForScope(
  section: string,
  cwd: string,
  options: SupiConfigScopeReadOptions,
): Record<string, unknown> | null {
  const stored = readStoredSupiConfigSection(section, cwd, options);
  if (options.scope === "global") return stored;
  return applicableProjectValues(stored, getSupiProjectTrustPolicy(section), options.trust);
}

/**
 * Read the stored values of one section and scope without the project trust filter.
 * Use it to show or edit stored values, such as in `/supi-settings`, or in a consumer that
 * applies project values only after its own `isSupiProjectConfigTrusted()` check.
 */
export function readStoredSupiConfigSection(
  section: string,
  cwd: string,
  options: { scope: "global" | "project" } & SupiConfigOptions,
): Record<string, unknown> | null {
  const config = readJsonFile(getSupiConfigPath(options.scope, cwd, { homeDir: options.homeDir }));
  return extractSection(config, section);
}

/** The config scope that supplies a value: a SuPi config file, or the package default. */
export type SupiConfigValueScope = "project" | "global" | "default";

/**
 * Return which scope supplies `section.key` under the resolution order of
 * {@link loadSupiConfig}: project, then global, then the package default. A project value
 * that does not apply under `trust` is skipped. Only the presence of the key counts: a
 * value that the package's loader rejects as invalid still reports the scope that sets it.
 */
export function resolveSupiConfigValueScope(
  section: string,
  key: string,
  cwd: string,
  options: SupiConfigOptions & { trust: SupiProjectTrust },
): SupiConfigValueScope {
  const project = loadSupiConfigSectionForScope(section, cwd, {
    scope: "project",
    trust: options.trust,
  });
  if (project && Object.hasOwn(project, key)) return "project";
  const global = loadSupiConfigSectionForScope(section, cwd, {
    scope: "global",
    homeDir: options.homeDir,
  });
  if (global && Object.hasOwn(global, key)) return "global";
  return "default";
}

export interface SupiConfigLocation {
  section: string;
  scope: "global" | "project";
  cwd: string;
}

/**
 * Write config values for a given extension section.
 */
export function writeSupiConfig(
  loc: SupiConfigLocation,
  value: Record<string, unknown>,
  options?: SupiConfigOptions,
): void {
  const configPath = getSupiConfigPath(loc.scope, loc.cwd, options);

  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });

  const existing = readJsonFile(configPath) ?? {};
  existing[loc.section] = {
    ...((existing[loc.section] as Record<string, unknown>) ?? {}),
    ...value,
  };

  fs.writeFileSync(configPath, `${JSON.stringify(existing, null, 2)}\n`, "utf-8");
}

/**
 * Replace one complete config section while preserving other sections.
 *
 * This is useful for nested settings that must remove stale keys as part of
 * one update. An empty section is removed from the config file.
 */
export function replaceSupiConfigSection(
  loc: SupiConfigLocation,
  value: Record<string, unknown>,
  options?: SupiConfigOptions,
): void {
  const configPath = getSupiConfigPath(loc.scope, loc.cwd, options);
  const existing = readJsonFile(configPath) ?? {};

  if (Object.keys(value).length > 0) existing[loc.section] = value;
  else delete existing[loc.section];

  const content = Object.keys(existing).length > 0 ? `${JSON.stringify(existing, null, 2)}\n` : "";
  if (content) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, content, "utf-8");
    return;
  }

  try {
    fs.unlinkSync(configPath);
  } catch {
    // File may not exist.
  }
}

/**
 * Remove a key from a config section.
 * Used by `interval default` to remove the project override.
 */
export function removeSupiConfigKey(
  loc: SupiConfigLocation,
  key: string,
  options?: SupiConfigOptions,
): void {
  const configPath = getSupiConfigPath(loc.scope, loc.cwd, options);

  const existing = readJsonFile(configPath);
  if (!existing) return;

  const sectionData = existing[loc.section] as Record<string, unknown> | undefined;
  if (!sectionData) return;

  delete sectionData[key];

  if (Object.keys(sectionData).length === 0) {
    delete existing[loc.section];
  }

  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });

  const content = Object.keys(existing).length > 0 ? `${JSON.stringify(existing, null, 2)}\n` : "";

  if (content) {
    // Directory guaranteed to exist since we just read from it
    fs.writeFileSync(configPath, content, "utf-8");
  } else {
    try {
      fs.unlinkSync(configPath);
    } catch {
      // File may not exist
    }
  }
}

function extractSection(
  config: Record<string, unknown> | null,
  section: string,
): Record<string, unknown> | null {
  if (!config) return null;
  const data = config[section];
  if (typeof data === "object" && data !== null && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return null;
}
