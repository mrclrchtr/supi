import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixedSupiProjectTrust, writeSupiConfig } from "@mrclrchtr/supi-core/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConsultingConfig } from "../../src/config.ts";
import {
  checkLegacyAntigravityConfig,
  checkLegacyDirectoriesConfig,
} from "../../src/legacy-config.ts";

let home: string;
let cwd: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "supi-consulting-legacy-test-"));
  cwd = join(home, "repo");
  await mkdir(cwd, { recursive: true });
  vi.stubEnv("PI_CODING_AGENT_DIR", join(home, ".pi", "agent"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

function save(section: string, scope: "global" | "project", value: Record<string, unknown>) {
  writeSupiConfig({ section, scope, cwd }, value);
}

function check(): string | undefined {
  return checkLegacyAntigravityConfig({ cwd, trust: fixedSupiProjectTrust(true) });
}

describe("legacy antigravity configuration", () => {
  it("stays quiet without a legacy section", () => {
    save("consulting", "global", { agentToolEnabled: false });
    expect(check()).toBeUndefined();
  });

  it("asks only for removal when an old true matches the default", () => {
    save("antigravity", "global", { agentToolEnabled: true });
    const warning = check();
    const globalConfigPath = join(home, ".pi", "agent", "supi", "config.json");
    expect(warning).toContain(`global ${globalConfigPath}, agentToolEnabled: true`);
    expect(warning).toContain("consulting.agentToolEnabled applies: it is true (default)");
    expect(warning).toContain("consulting_run is enabled");
    expect(warning).toContain("no setting change is needed");
  });

  it("explains how to keep an old disable without changing the configuration", () => {
    save("antigravity", "global", { agentToolEnabled: false });
    const warning = check();
    expect(warning).toContain("it is true (default), so consulting_run is enabled");
    expect(warning).toContain("set consulting.agentToolEnabled to false");
    expect(loadConsultingConfig(cwd, fixedSupiProjectTrust(true)).agentToolEnabled).toBe(true);
  });

  it("reports the new section as effective when both sections exist", () => {
    save("antigravity", "global", { agentToolEnabled: false });
    save("consulting", "project", { agentToolEnabled: false });
    const warning = check();
    expect(warning).toContain("it is false (project consulting.agentToolEnabled)");
    expect(warning).toContain("consulting_run is disabled");
    expect(warning).toContain("no setting change is needed");
  });
});

describe("legacy additional directories key", () => {
  it("stays quiet when only the current key is configured", () => {
    save("consulting", "global", { additionalDirectories: ["/tmp"] });
    expect(checkLegacyDirectoriesConfig({ cwd })).toBeUndefined();
  });

  it("ignores read-only grants and names where to move them", () => {
    save("consulting", "global", { additionalReadOnlyDirectories: ["/tmp"] });
    save("consulting", "project", { additionalReadOnlyDirectories: ["/tmp"] });
    const warning = checkLegacyDirectoriesConfig({ cwd });
    const globalConfigPath = join(home, ".pi", "agent", "supi", "config.json");
    const projectConfigPath = join(cwd, ".pi", "supi", "config.json");
    expect(warning).toContain("ignores consulting.additionalReadOnlyDirectories");
    expect(warning).toContain(`global ${globalConfigPath}; project ${projectConfigPath}`);
    expect(warning).toContain("add it to consulting.additionalDirectories");
    expect(loadConsultingConfig(cwd, fixedSupiProjectTrust(true)).additionalDirectories).toEqual(
      [],
    );
  });
});
