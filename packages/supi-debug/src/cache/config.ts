// Configuration for historical cache forensics.

import { loadSupiConfigSectionForScope } from "@mrclrchtr/supi-core/config";

/** Settings that affect cache-forensics queries. */
export interface CacheForensicsConfig extends Record<string, unknown> {
  /** Percentage-point drop used for unknown-cause findings. */
  regressionThreshold: number;
  /** Gap in minutes used to classify unknown findings as idle. */
  idleThresholdMinutes: number;
  /** Activate the opt-in `cache_forensics` agent tool. */
  agentToolEnabled: boolean;
}

export const CACHE_FORENSICS_DEFAULTS: CacheForensicsConfig = {
  regressionThreshold: 25,
  idleThresholdMinutes: 5,
  agentToolEnabled: false,
};

/**
 * Load forensics settings from the current or legacy cache section.
 *
 * The old `enabled` and `notifications` settings are intentionally ignored.
 * Pi owns live cache notices through `notices.cacheMisses`.
 */
export function loadCacheForensicsConfig(cwd: string, homeDir?: string): CacheForensicsConfig {
  const legacy = loadSection("cache-monitor", cwd, homeDir);
  const current = loadSection("cache", cwd, homeDir);
  const merged = { ...CACHE_FORENSICS_DEFAULTS, ...legacy, ...current };

  return {
    regressionThreshold: finiteNumber(
      merged.regressionThreshold,
      CACHE_FORENSICS_DEFAULTS.regressionThreshold,
    ),
    idleThresholdMinutes: finiteNumber(
      merged.idleThresholdMinutes,
      CACHE_FORENSICS_DEFAULTS.idleThresholdMinutes,
    ),
    agentToolEnabled: merged.agentToolEnabled === true,
  };
}

/**
 * The section that supplies `agentToolEnabled`: `cache`, or the legacy `cache-monitor`
 * when only it sets the key. Names the setting in the tool's activation cause.
 */
export function cacheForensicsToolSection(cwd: string, homeDir?: string): string {
  if (Object.hasOwn(loadSection("cache", cwd, homeDir), "agentToolEnabled")) return "cache";
  if (Object.hasOwn(loadSection("cache-monitor", cwd, homeDir), "agentToolEnabled")) {
    return "cache-monitor";
  }
  return "cache";
}

function loadSection(
  section: string,
  cwd: string,
  homeDir: string | undefined,
): Record<string, unknown> {
  const global = loadSupiConfigSectionForScope(section, cwd, { scope: "global", homeDir }) ?? {};
  const project = loadSupiConfigSectionForScope(section, cwd, { scope: "project", homeDir }) ?? {};
  return { ...global, ...project };
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
