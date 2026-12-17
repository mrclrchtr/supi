import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { SettingsModule } from "@mrclrchtr/supi-core/settings";
import { SUPI_SETTINGS_COLLECT_EVENT } from "@mrclrchtr/supi-core/settings";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CACHE_FORENSICS_DEFAULTS,
  cacheForensicsToolSection,
  loadCacheForensicsConfig,
} from "../../../src/cache/config.ts";
import { registerCacheForensicsSettings } from "../../../src/cache/settings-registration.ts";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cache-forensics-settings-test-"));
}

const testFiles: string[] = [];

function useTempRoot(): string {
  const root = makeTempDir();
  testFiles.push(root);
  vi.stubEnv("PI_CODING_AGENT_DIR", path.join(root, ".pi", "agent"));
  return root;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of testFiles) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  testFiles.length = 0;
});

describe("CacheForensicsConfig", () => {
  it("returns default thresholds when no config exists", () => {
    const root = useTempRoot();

    expect(loadCacheForensicsConfig(path.join(root, "project"))).toEqual({
      regressionThreshold: 25,
      idleThresholdMinutes: 5,
      agentToolEnabled: false,
    });
  });

  it("reads current cache thresholds over legacy values", () => {
    const root = useTempRoot();
    const cwd = path.join(root, "project");

    fs.mkdirSync(path.join(root, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".pi/agent/supi/config.json"),
      JSON.stringify({ "cache-monitor": { regressionThreshold: 10, idleThresholdMinutes: 2 } }),
    );
    fs.mkdirSync(path.join(cwd, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".pi/supi/config.json"),
      JSON.stringify({ cache: { regressionThreshold: 40 } }),
    );

    expect(loadCacheForensicsConfig(cwd)).toEqual({
      regressionThreshold: 40,
      idleThresholdMinutes: 2,
      agentToolEnabled: false,
    });
  });

  it("names the legacy section as the tool switch source only when it alone sets the switch", () => {
    const root = useTempRoot();
    const cwd = path.join(root, "project");
    expect(cacheForensicsToolSection(cwd)).toBe("cache");

    fs.mkdirSync(path.join(root, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".pi/agent/supi/config.json"),
      JSON.stringify({ "cache-monitor": { agentToolEnabled: true } }),
    );
    expect(cacheForensicsToolSection(cwd)).toBe("cache-monitor");

    fs.mkdirSync(path.join(cwd, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".pi/supi/config.json"),
      JSON.stringify({ cache: { agentToolEnabled: false } }),
    );
    expect(cacheForensicsToolSection(cwd)).toBe("cache");
  });

  it("registers the tool switch and the two forensics thresholds", async () => {
    const root = useTempRoot();
    const pi = createPiMock();
    registerCacheForensicsSettings(pi);
    let module: SettingsModule | undefined;
    pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, {
      add(candidate: SettingsModule) {
        module = candidate;
      },
    });

    expect(module?.label).toBe("Cache Forensics");
    const snapshot = await module?.read({ scope: "project", cwd: path.join(root, "project") });
    expect(snapshot?.rows.map((row) => row.field.key)).toEqual([
      "agentToolEnabled",
      "regressionThreshold",
      "idleThresholdMinutes",
    ]);
  });

  it("ignores old live-monitor settings", () => {
    const root = useTempRoot();
    const cwd = path.join(root, "project");

    fs.mkdirSync(path.join(cwd, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".pi/supi/config.json"),
      JSON.stringify({ cache: { enabled: false, notifications: false } }),
    );

    expect(loadCacheForensicsConfig(cwd)).toEqual(CACHE_FORENSICS_DEFAULTS);
  });
});
