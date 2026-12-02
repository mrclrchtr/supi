// Cache-forensics settings registration.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";
import { syncCacheForensicsTool } from "../tool/cache_forensics/register.ts";
import { CACHE_FORENSICS_DEFAULTS } from "./config.ts";

const THRESHOLD_VALUES = ["5", "10", "15", "20", "25", "30", "35", "40", "45", "50"];
const IDLE_THRESHOLD_VALUES = ["1", "2", "3", "5", "10", "15", "20", "30", "45", "60"];

/** Register the cache_forensics tool switch and the thresholds of historical cache forensics. */
export function registerCacheForensicsSettings(pi: ExtensionAPI, homeDir?: string): void {
  registerSettings(
    pi,
    defineConfigSettings({
      id: "cache",
      label: "Cache Forensics",
      section: "cache",
      defaults: CACHE_FORENSICS_DEFAULTS,
      fields: [
        {
          kind: "boolean" as const,
          key: "agentToolEnabled",
          label: "Cache Forensics Tool",
          description: "Give the agent the cache_forensics tool to investigate past cache misses",
        },
        {
          kind: "number" as const,
          key: "regressionThreshold",
          label: "Regression Threshold",
          description: "Percentage-point drop included as an unknown-cause finding",
          values: THRESHOLD_VALUES,
        },
        {
          kind: "number" as const,
          key: "idleThresholdMinutes",
          label: "Idle Threshold",
          description: "Minutes between requests used to classify a finding as idle",
          values: IDLE_THRESHOLD_VALUES,
        },
      ],
      afterPersist: ({ cwd }) => syncCacheForensicsTool(pi, cwd, homeDir),
      ...(homeDir ? { homeDir } : {}),
    }),
  );
}
