import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fixedSupiProjectTrust, writeSupiConfig } from "@mrclrchtr/supi-core/config";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

const settingsMocks = vi.hoisted(() => ({
  define: vi.fn((options) => options),
  register: vi.fn(),
}));

vi.mock("@mrclrchtr/supi-core/settings", () => ({
  defineConfigSettings: settingsMocks.define,
  registerSettings: settingsMocks.register,
}));

import {
  AGENT_CONFIG_SECTION,
  AGENT_DEFAULTS,
  loadAgentConfig,
  registerAgentSettings,
} from "../../src/config.ts";
import { agentProfileCatalogueStore } from "../../src/session.ts";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "supi-agent-config-test-"));
}

describe("Agent Run config", () => {
  beforeEach(() => vi.clearAllMocks());

  it("enables the Agent Run tool by default", () => {
    const homeDir = makeTempDir();
    try {
      expect(
        loadAgentConfig(path.join(homeDir, "repo"), fixedSupiProjectTrust(true), homeDir),
      ).toEqual({
        agentToolEnabled: true,
        maxConcurrentRuns: 4,
        bootstrapCommand: "",
      });
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  it("loads a project setting that disables the Agent Run tool", () => {
    const homeDir = makeTempDir();
    const cwd = path.join(homeDir, "repo");
    fs.mkdirSync(cwd, { recursive: true });
    try {
      writeSupiConfig(
        { section: AGENT_CONFIG_SECTION, scope: "project", cwd },
        { agentToolEnabled: false },
        { homeDir },
      );

      expect(loadAgentConfig(cwd, fixedSupiProjectTrust(true), homeDir).agentToolEnabled).toBe(
        false,
      );
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  it("registers the Agent Run availability setting", () => {
    registerAgentSettings({} as never);

    expect(settingsMocks.define).toHaveBeenCalledWith(
      expect.objectContaining({
        id: AGENT_CONFIG_SECTION,
        defaults: AGENT_DEFAULTS,
        fields: [
          expect.objectContaining({ kind: "boolean", key: "agentToolEnabled" }),
          expect.objectContaining({ kind: "number", key: "maxConcurrentRuns" }),
          expect.objectContaining({ kind: "string", key: "bootstrapCommand" }),
        ],
      }),
    );
    expect(settingsMocks.register).toHaveBeenCalledOnce();
  });

  it("applies Agent Run availability changes to the current session", async () => {
    const homeDir = makeTempDir();
    const cwd = path.join(homeDir, "repo");
    fs.mkdirSync(cwd, { recursive: true });
    const pi = createPiMock();
    pi.setActiveTools(["read", "agent_run"]);

    try {
      await agentProfileCatalogueStore.reload({ cwd, agentDir: homeDir, projectTrusted: false });
      registerAgentSettings(pi, homeDir);
      const options = settingsMocks.define.mock.calls.at(-1)?.[0] as
        | { afterPersist?: (change: { cwd: string }) => void }
        | undefined;

      writeSupiConfig(
        { section: AGENT_CONFIG_SECTION, scope: "project", cwd },
        { agentToolEnabled: false },
        { homeDir },
      );
      options?.afterPersist?.({ cwd, trust: fixedSupiProjectTrust(true) } as never);
      expect(pi.getActiveTools()).toEqual(["read"]);

      writeSupiConfig(
        { section: AGENT_CONFIG_SECTION, scope: "project", cwd },
        { agentToolEnabled: true },
        { homeDir },
      );
      options?.afterPersist?.({ cwd, trust: fixedSupiProjectTrust(true) } as never);
      expect(pi.getActiveTools()).toEqual(["read", "agent_run"]);
    } finally {
      agentProfileCatalogueStore.clear();
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });
});
