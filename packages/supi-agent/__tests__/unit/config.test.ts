import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fixedSupiProjectTrust, writeSupiConfig } from "@mrclrchtr/supi-core/config";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  let root: string;
  let agentDir: string;
  let cwd: string;

  beforeEach(() => {
    vi.clearAllMocks();
    root = makeTempDir();
    agentDir = path.join(root, ".pi", "agent");
    cwd = path.join(root, "repo");
    fs.mkdirSync(cwd, { recursive: true });
  });

  afterEach(() => {
    agentProfileCatalogueStore.clear();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("enables the Agent Run tool by default", () => {
    expect(loadAgentConfig(cwd, fixedSupiProjectTrust(true))).toEqual({
      agentToolEnabled: true,
      maxConcurrentRuns: 4,
      bootstrapCommand: "",
    });
  });

  it("loads a project setting that disables the Agent Run tool", () => {
    writeSupiConfig(
      { section: AGENT_CONFIG_SECTION, scope: "project", cwd },
      { agentToolEnabled: false },
    );

    expect(loadAgentConfig(cwd, fixedSupiProjectTrust(true)).agentToolEnabled).toBe(false);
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
    const pi = createPiMock();
    pi.setActiveTools(["read", "agent_run"]);
    await agentProfileCatalogueStore.reload({ cwd, agentDir, projectTrusted: false });
    registerAgentSettings(pi);
    const options = settingsMocks.define.mock.calls.at(-1)?.[0] as
      | { afterPersist?: (change: { cwd: string }) => void }
      | undefined;

    writeSupiConfig(
      { section: AGENT_CONFIG_SECTION, scope: "project", cwd },
      { agentToolEnabled: false },
    );
    options?.afterPersist?.({ cwd, trust: fixedSupiProjectTrust(true) } as never);
    expect(pi.getActiveTools()).toEqual(["read"]);

    writeSupiConfig(
      { section: AGENT_CONFIG_SECTION, scope: "project", cwd },
      { agentToolEnabled: true },
    );
    options?.afterPersist?.({ cwd, trust: fixedSupiProjectTrust(true) } as never);
    expect(pi.getActiveTools()).toEqual(["read", "agent_run"]);
  });
});
