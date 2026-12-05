import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  notifyIgnoredSupiProjectSettings,
  supiProjectTrust,
  UNTRUSTED_SUPI_PROJECT,
} from "@mrclrchtr/supi-core/config";
import { registerContextProvider } from "@mrclrchtr/supi-core/context";
import {
  clearDebugEvents,
  getDebugSummary,
  isDebugRegistryEnabled,
  recordDebugEvent,
  subscribeDebugPersistence,
} from "@mrclrchtr/supi-core/debug";
import { isAgentRunChild } from "@mrclrchtr/supi-core/session";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";
import { registerCacheSurfaces } from "./cache/register.ts";
import { registerDebugCommand } from "./command.ts";
import {
  applyDebugConfig,
  DEBUG_DEFAULTS,
  DEBUG_SECTION,
  normalizeMaxEvents,
  syncLiveDebugRegistry,
} from "./config.ts";
import { collectRuntimeProvenance, RUNTIME_PROVENANCE_CATEGORY } from "./provenance.ts";
import { registerDebugMessageRenderer } from "./renderer.ts";
import { registerRetiredPackageWarnings } from "./retired-packages.ts";
import { DEBUG_EVENT_ENTRY_TYPE } from "./session-events.ts";
import { maybeLogLoadStatus } from "./status-log.ts";
import { registerDebugTool } from "./tool/debug/register.ts";
import { registerTuiRenderTool, syncTuiRenderTool } from "./tool/tui_render/register.ts";
import { registerToolingRetroCommand } from "./tooling-retro/register.ts";

const baseDir = dirname(dirname(fileURLToPath(import.meta.url)));

function registerDebugSettings(pi: ExtensionAPI): void {
  registerSettings(
    pi,
    defineConfigSettings({
      id: "debug",
      label: "Debug",
      section: DEBUG_SECTION,
      defaults: DEBUG_DEFAULTS,
      fields: [
        {
          kind: "boolean" as const,
          key: "enabled",
          label: "Enabled",
          description: "Enable/disable session-local SuPi debug event capture",
        },
        {
          kind: "enum" as const,
          key: "agentAccess",
          label: "Agent Access",
          description: "Control whether the agent can fetch sanitized or raw debug events",
          values: ["off", "sanitized", "raw"],
        },
        {
          kind: "number" as const,
          key: "maxEvents",
          label: "Max Events",
          description: "Maximum session-local debug events retained in memory",
          values: ["50", "100", "250", "500"],
        },
        {
          kind: "enum" as const,
          key: "persistLevel",
          label: "Persist Level",
          description:
            "Minimum level written to the session file; lower levels stay in the live buffer only",
          values: ["debug", "info", "warning", "error"],
        },
        {
          kind: "boolean" as const,
          // biome-ignore lint/security/noSecrets: Configuration field name, not a credential.
          key: "agentRunRetrospectivesEnabled",
          label: "Agent Run Retrospectives",
          description:
            "Allow completed Agent Runs to request a retrospective when Debug logging is active",
        },
        {
          kind: "boolean" as const,
          key: "tuiRenderTool",
          label: "TUI Render Tool",
          description:
            "Give the agent the tui_render tool to see how tool results render in the TUI",
        },
      ],
      afterPersist: ({ cwd, trust }) => {
        syncLiveDebugRegistry(cwd, trust);
        syncTuiRenderTool(pi, cwd, trust);
      },
    }),
  );
}

/**
 * Record which SuPi code this session runs, once per `session_start` (startup,
 * reload, new, resume, fork), so evidence collectors can filter by code state.
 */
async function recordRuntimeProvenance(cwd: string, reason: string): Promise<void> {
  if (!isDebugRegistryEnabled()) return;
  const provenance = await collectRuntimeProvenance(baseDir);
  recordDebugEvent({
    source: "supi-debug",
    level: "info",
    category: RUNTIME_PROVENANCE_CATEGORY,
    message: "SuPi runtime provenance",
    cwd,
    data: { ...provenance, reason },
  });
}

function buildSummaryData(): Record<string, string | number> | null {
  const summary = getDebugSummary();
  if (!summary) return null;

  const data: Record<string, string | number> = { total: summary.total };
  for (const [level, count] of Object.entries(summary.byLevel)) {
    if (count !== undefined) data[`level:${level}`] = count;
  }
  for (const [source, count] of Object.entries(summary.bySource)) {
    data[`source:${source}`] = count;
  }
  return data;
}

/**
 * Register the shared SuPi debug command, settings, context summary, and agent tool,
 * plus prompt-cache history and forensics (formerly `supi-cache`).
 */
export default function debugExtension(pi: ExtensionAPI) {
  // User-facing only: an Agent Run child that loads the session's extensions skips it.
  if (isAgentRunChild(pi)) return;
  // session_start re-applies the config from ctx.cwd.
  // biome-ignore lint/plugin: no session context exists in the extension factory.
  applyDebugConfig(process.cwd(), UNTRUSTED_SUPI_PROJECT);
  registerDebugSettings(pi);
  registerDebugMessageRenderer(pi);
  const unsubscribeDebugPersistence = subscribeDebugPersistence((event) => {
    pi.appendEntry(DEBUG_EVENT_ENTRY_TYPE, event);
  });

  registerContextProvider({
    id: "debug",
    label: "Debug",
    getData: buildSummaryData,
  });

  pi.on("session_start", async (event, ctx) => {
    clearDebugEvents();
    notifyIgnoredSupiProjectSettings(ctx);
    const trust = supiProjectTrust(ctx);
    applyDebugConfig(ctx.cwd, trust);
    syncTuiRenderTool(pi, ctx.cwd, trust);
    await recordRuntimeProvenance(ctx.cwd, event.reason);
  });

  pi.on("resources_discover", async (_event, ctx) => {
    maybeLogLoadStatus(pi, ctx.cwd, "resources_discover");
    // Standalone installs and workspace-root loads expose the same resources.
    return { skillPaths: [join(baseDir, "skills")] };
  });

  pi.on("session_shutdown", () => {
    unsubscribeDebugPersistence();
  });

  registerDebugCommand(pi, applyDebugConfig, normalizeMaxEvents);
  registerToolingRetroCommand(pi);
  registerDebugTool(pi);
  registerTuiRenderTool(pi);
  registerCacheSurfaces(pi);
  registerRetiredPackageWarnings(pi);
}
