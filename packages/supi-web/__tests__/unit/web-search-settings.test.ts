import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { type SettingsModule, SUPI_SETTINGS_COLLECT_EVENT } from "@mrclrchtr/supi-core/settings";
import { createPiMock, makeCtx, markSupiProjectTrusted } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadWebConfig } from "../../src/config.ts";
import { registerWebSettings } from "../../src/settings-registration.ts";
import { createFakeBx } from "../helpers/fake-bx.ts";

type SettingsCollector = { add: (module: SettingsModule) => void };

function collectSettings(pi: ReturnType<typeof createPiMock>): SettingsModule {
  let module: SettingsModule | undefined;
  const collector: SettingsCollector = {
    add: (candidate) => {
      module = candidate;
    },
  };
  pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, collector);
  if (!module) throw new Error("Web settings were not registered");
  return module;
}

describe("Web Search settings", () => {
  const originalPath = process.env.PATH;
  const tempDirectories: string[] = [];

  afterEach(() => {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    vi.unstubAllEnvs();
    for (const directory of tempDirectories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("uses enabled defaults and keeps global and project values separate", async () => {
    const agentDir = mkdtempSync(join(tmpdir(), "supi-web-agent-"));
    const cwd = mkdtempSync(join(tmpdir(), "supi-web-project-"));
    tempDirectories.push(agentDir, cwd);
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
    const pi = createPiMock();
    registerWebSettings(pi);
    const module = collectSettings(pi);

    const initial = await module.read({ scope: "project", cwd });
    expect(initial.rows[0]).toMatchObject({ editValue: "on", source: "default" });

    const globalNotice = await module.apply({
      scope: "global",
      cwd,
      fieldKey: "webSearchEnabled",
      action: { kind: "set", value: "off" },
    });
    expect(globalNotice.notice).toBeUndefined();

    const inherited = await module.read({ scope: "project", cwd });
    expect(inherited.rows[0]).toMatchObject({ editValue: "off", source: "global" });

    await module.apply({
      scope: "project",
      cwd,
      fieldKey: "webSearchEnabled",
      action: { kind: "set", value: "on" },
    });
    const overridden = await module.read({ scope: "project", cwd });
    expect(overridden.rows[0]).toMatchObject({ editValue: "on", source: "project" });

    const resetNotice = await module.apply({
      scope: "project",
      cwd,
      fieldKey: "webSearchEnabled",
      action: { kind: "unset" },
    });
    expect(resetNotice.notice).toBeUndefined();
    expect((await module.read({ scope: "project", cwd })).rows[0]).toMatchObject({
      editValue: "off",
      source: "global",
    });
  });

  it("toggles web_search in the running session without /reload", async () => {
    const fake = createFakeBx();
    tempDirectories.push(fake.directory, fake.cwd);
    const agentDir = mkdtempSync(join(tmpdir(), "supi-web-agent-"));
    tempDirectories.push(agentDir);
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
    process.env.PATH = fake.directory;
    const pi = createPiMock();
    registerWebSettings(pi);
    const module = collectSettings(pi);
    pi.setActiveTools(["read"]);

    const on = await module.apply({
      scope: "project",
      cwd: fake.cwd,
      fieldKey: "webSearchEnabled",
      action: { kind: "set", value: "on" },
    });
    expect(on.notice).toBeUndefined();
    expect(pi.getActiveTools()).toEqual(["read", "web_search"]);

    const off = await module.apply({
      scope: "project",
      cwd: fake.cwd,
      fieldKey: "webSearchEnabled",
      action: { kind: "set", value: "off" },
    });
    expect(off.notice).toBeUndefined();
    expect(pi.getActiveTools()).toEqual(["read"]);
  });

  it("keeps Firecrawl off by default and respects scoped enable, disable, and reset", async () => {
    const agentDir = mkdtempSync(join(tmpdir(), "supi-web-agent-"));
    const cwd = mkdtempSync(join(tmpdir(), "supi-web-project-"));
    tempDirectories.push(agentDir, cwd);
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
    vi.stubEnv("FIRECRAWL_API_KEY", undefined);
    const pi = createPiMock();
    registerWebSettings(pi);
    const module = collectSettings(pi);
    const firecrawlRow = async () =>
      (await module.read({ scope: "project", cwd })).rows.find(
        (row) => row.field.key === "firecrawlEnabled",
      );
    expect(await firecrawlRow()).toMatchObject({ editValue: "off", source: "default" });
    expect(loadWebConfig(cwd, fixedSupiProjectTrust(true)).firecrawlEnabled).toBe(false);

    const enabled = await module.apply({
      scope: "global",
      cwd,
      fieldKey: "firecrawlEnabled",
      action: { kind: "set", value: "on" },
    });
    expect(enabled.notice).toMatchObject({ level: "warning" });
    expect(enabled.notice?.message).toContain("FIRECRAWL_API_KEY");
    expect(enabled.notice?.message).not.toContain("/reload");
    expect(await firecrawlRow()).toMatchObject({ editValue: "on", source: "global" });
    expect(loadWebConfig(cwd, fixedSupiProjectTrust(true)).firecrawlEnabled).toBe(true);

    markSupiProjectTrusted(cwd);
    const disabled = await module.apply({
      scope: "project",
      cwd,
      ctx: makeCtx({ cwd, isProjectTrusted: () => true }) as never,
      fieldKey: "firecrawlEnabled",
      action: { kind: "set", value: "off" },
    });
    expect(disabled.notice).toMatchObject({ level: "info" });
    expect(await firecrawlRow()).toMatchObject({ editValue: "off", source: "project" });
    expect(loadWebConfig(cwd, fixedSupiProjectTrust(true)).firecrawlEnabled).toBe(false);

    await module.apply({
      scope: "project",
      cwd,
      fieldKey: "firecrawlEnabled",
      action: { kind: "unset" },
    });
    expect(await firecrawlRow()).toMatchObject({ editValue: "on", source: "global" });
    await module.apply({
      scope: "global",
      cwd,
      fieldKey: "firecrawlEnabled",
      action: { kind: "unset" },
    });
    expect(await firecrawlRow()).toMatchObject({ editValue: "off", source: "default" });
    expect(loadWebConfig(cwd, fixedSupiProjectTrust(true)).firecrawlEnabled).toBe(false);
    expect(pi.setActiveTools).not.toHaveBeenCalled();
  });

  it("switches providers live without letting an untrusted project redirect queries", async () => {
    const agentDir = mkdtempSync(join(tmpdir(), "supi-web-agent-"));
    const cwd = mkdtempSync(join(tmpdir(), "supi-web-project-"));
    tempDirectories.push(agentDir, cwd);
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
    vi.stubEnv("PATH", cwd);
    vi.stubEnv("EXA_API_KEY", "");
    const pi = createPiMock();
    pi.setActiveTools(["read"]);
    registerWebSettings(pi);
    const settings = collectSettings(pi);
    const select = (scope: "global" | "project", value: string) =>
      settings.apply({ scope, cwd, fieldKey: "webSearchProvider", action: { kind: "set", value } });

    expect((await select("global", "exa")).notice?.message).toContain("EXA_API_KEY");
    expect(pi.getActiveTools()).toEqual(["read"]);
    vi.stubEnv("EXA_API_KEY", "fixture-key");
    await select("global", "exa");
    expect(pi.getActiveTools()).toContain("web_search");
    await select("project", "brave");
    expect(pi.getActiveTools()).toContain("web_search");
    expect(loadWebConfig(cwd, fixedSupiProjectTrust(false)).webSearchProvider).toBe("exa");
    expect(loadWebConfig(cwd, fixedSupiProjectTrust(true)).webSearchProvider).toBe("brave");
    await select("global", "brave");
    expect(pi.getActiveTools()).toEqual(["read"]);
  });

  it("warns when enabling without bx and keeps the preference enabled", async () => {
    const agentDir = mkdtempSync(join(tmpdir(), "supi-web-agent-"));
    const cwd = mkdtempSync(join(tmpdir(), "supi-web-project-"));
    const emptyPath = mkdtempSync(join(tmpdir(), "supi-web-empty-path-"));
    tempDirectories.push(agentDir, cwd, emptyPath);
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
    process.env.PATH = emptyPath;

    const pi = createPiMock();
    registerWebSettings(pi);
    const module = collectSettings(pi);
    const result = await module.apply({
      scope: "project",
      cwd,
      fieldKey: "webSearchEnabled",
      action: { kind: "set", value: "on" },
    });

    expect(result.notice?.level).toBe("warning");
    expect(result.notice?.message).toContain("bx");
    expect(result.notice?.message).toContain("/reload");
    expect((await module.read({ scope: "project", cwd })).rows[0]).toMatchObject({
      editValue: "on",
      source: "project",
    });
    expect(pi.setActiveTools).not.toHaveBeenCalled();
  });
});
