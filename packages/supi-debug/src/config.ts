// Debug config loading and live registry synchronization.

import {
  defineSupiConfigSection,
  loadSupiConfig,
  type SupiProjectTrust,
} from "@mrclrchtr/supi-core/config";
import {
  clearDebugEvents,
  configureDebugRegistry,
  DEBUG_REGISTRY_DEFAULTS,
  type DebugAgentAccess,
  type DebugLevel,
  isDebugLevel,
} from "@mrclrchtr/supi-core/debug";

export const DEBUG_SECTION = "debug";

export interface DebugConfig extends Record<string, unknown> {
  enabled: boolean;
  agentAccess: DebugAgentAccess;
  maxEvents: number;
  agentRunRetrospectivesEnabled: boolean;
  persistLevel: DebugLevel;
  /** Activate the opt-in `tui_render` tool. Not part of the shared debug registry config. */
  tuiRenderTool: boolean;
}

export const DEBUG_DEFAULTS: DebugConfig = { ...DEBUG_REGISTRY_DEFAULTS, tuiRenderTool: false };

/**
 * The `debug` section. Local logging switches apply without project trust; agent access to
 * event data, persistence into session files, and retrospective model requests need it.
 */
export const DEBUG_CONFIG = defineSupiConfigSection({
  section: DEBUG_SECTION,
  defaults: DEBUG_DEFAULTS,
  trustExemptKeys: ["enabled", "maxEvents", "tuiRenderTool"],
});

function normalizeAgentAccess(value: string): DebugAgentAccess {
  return value === "off" || value === "raw" ? value : "sanitized";
}

export function normalizeMaxEvents(value: string | number): number {
  const parsed = typeof value === "number" ? value : Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEBUG_DEFAULTS.maxEvents;
}

function normalizePersistLevel(value: unknown): DebugLevel {
  return isDebugLevel(value) ? value : DEBUG_DEFAULTS.persistLevel;
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (
      normalized === "true" ||
      normalized === "on" ||
      normalized === "1" ||
      normalized === "yes"
    ) {
      return true;
    }
    if (
      normalized === "false" ||
      normalized === "off" ||
      normalized === "0" ||
      normalized === "no" ||
      normalized === ""
    ) {
      return false;
    }
    return fallback;
  }

  if (value === 1) return true;
  if (value === 0) return false;
  return fallback;
}

export function loadDebugConfig(cwd: string, trust: SupiProjectTrust): DebugConfig {
  const config = loadSupiConfig(DEBUG_CONFIG, cwd, trust);
  return {
    enabled: normalizeBoolean(config.enabled, DEBUG_DEFAULTS.enabled),
    agentAccess: normalizeAgentAccess(String(config.agentAccess)),
    maxEvents: normalizeMaxEvents(config.maxEvents),
    agentRunRetrospectivesEnabled: normalizeBoolean(
      config.agentRunRetrospectivesEnabled,
      DEBUG_DEFAULTS.agentRunRetrospectivesEnabled,
    ),
    persistLevel: normalizePersistLevel(config.persistLevel),
    tuiRenderTool: normalizeBoolean(config.tuiRenderTool, DEBUG_DEFAULTS.tuiRenderTool),
  };
}

export function applyDebugConfig(cwd: string, trust: SupiProjectTrust): DebugConfig {
  const config = loadDebugConfig(cwd, trust);
  const { tuiRenderTool: _tuiRenderTool, ...registryConfig } = config;
  configureDebugRegistry(registryConfig);
  return config;
}

export function syncLiveDebugRegistry(cwd: string, trust: SupiProjectTrust): DebugConfig {
  const config = applyDebugConfig(cwd, trust);
  if (!config.enabled) {
    clearDebugEvents();
  }
  return config;
}
