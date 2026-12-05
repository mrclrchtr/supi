import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import type { SettingsModule } from "@mrclrchtr/supi-core/settings";
import { SUPI_SETTINGS_COLLECT_EVENT } from "@mrclrchtr/supi-core/settings";
import { createPiMock, makeCtx, markSupiProjectTrusted } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it } from "vitest";
import {
  CODE_INTELLIGENCE_DEFAULTS,
  loadCodeIntelligenceConfig,
  loadProjectFileAssociations,
  registerCodeIntelligenceSettings,
  resolveOverviewEnabled,
} from "../../src/config.ts";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "code-intelligence-config-test-"));
}

function collectModule(pi: ExtensionAPI): SettingsModule {
  let captured: SettingsModule | undefined;
  pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, {
    add(module: SettingsModule) {
      captured = module;
    },
  });
  expect(captured).toBeDefined();
  return captured as SettingsModule;
}

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
  tempDirs.length = 0;
});

describe("CodeIntelligenceConfig", () => {
  it("uses default instruction file names and enabled overview", () => {
    expect(CODE_INTELLIGENCE_DEFAULTS).toEqual({
      instructionFileNames: ["CLAUDE.md", "AGENTS.md"],
      overviewEnabled: true,
      exclude: [],
    });
  });

  it("does not validate the removed exclusion while loading general config", () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ lsp: { exclude: ["fixtures/"] } }),
    );

    expect(
      loadCodeIntelligenceConfig(tmpDir, fixedSupiProjectTrust(true), tmpDir).overviewEnabled,
    ).toBe(true);
    expect(resolveOverviewEnabled(tmpDir, fixedSupiProjectTrust(true), tmpDir)).toBe(true);
  });

  it("loads trusted project-only file associations", () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({
        "code-intelligence": {
          fileAssociations: [{ pattern: "vendor/**/*.h", language: "cpp" }],
        },
      }),
    );

    const resolver = loadProjectFileAssociations(tmpDir, fixedSupiProjectTrust(true));

    expect(resolver.languageForFile(path.join(tmpDir, "vendor/sdk/api.h"))).toBe("cpp");
    expect(resolver.languageForFile(path.join(tmpDir, "api.h"))).toBe("c");
  });

  it.each([null, "**/*.h", [{ pattern: "**/*.h", language: "rust" }]])(
    "reports invalid trusted association configuration: %j",
    (fileAssociations) => {
      const tmpDir = makeTempDir();
      tempDirs.push(tmpDir);
      fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, ".pi/supi/config.json"),
        JSON.stringify({ "code-intelligence": { fileAssociations } }),
      );

      expect(() => loadProjectFileAssociations(tmpDir, fixedSupiProjectTrust(true))).toThrow(
        `Invalid trusted project configuration in ${path.join(tmpDir, ".pi/supi/config.json")}`,
      );
    },
  );

  it("keeps a resolver snapshot until the caller loads it again", () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    const configPath = path.join(tmpDir, ".pi/supi/config.json");
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        "code-intelligence": {
          fileAssociations: [{ pattern: "**/*.h", language: "cpp" }],
        },
      }),
    );
    const snapshot = loadProjectFileAssociations(tmpDir, fixedSupiProjectTrust(true));
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        "code-intelligence": {
          fileAssociations: [{ pattern: "**/*.h", language: "c" }],
        },
      }),
    );

    expect(snapshot.languageForFile(path.join(tmpDir, "api.h"))).toBe("cpp");
    expect(
      loadProjectFileAssociations(tmpDir, fixedSupiProjectTrust(true)).languageForFile(
        path.join(tmpDir, "api.h"),
      ),
    ).toBe("c");
  });

  it("does not read invalid associations from an untrusted project", () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ "code-intelligence": { fileAssociations: "not-an-array" } }),
    );

    const resolver = loadProjectFileAssociations(tmpDir, fixedSupiProjectTrust(false));

    expect(resolver.languageForFile(path.join(tmpDir, "api.h"))).toBe("c");
  });

  it("loads code-intelligence.instructionFileNames from project config", () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ "code-intelligence": { instructionFileNames: ["RULES.md"] } }),
    );

    expect(
      loadCodeIntelligenceConfig(tmpDir, fixedSupiProjectTrust(true), tmpDir).instructionFileNames,
    ).toEqual(["RULES.md"]);
    expect(
      loadCodeIntelligenceConfig(tmpDir, fixedSupiProjectTrust(true), tmpDir).overviewEnabled,
    ).toBe(true);
  });

  it("ignores every project value without project trust", () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({
        "code-intelligence": { instructionFileNames: ["EVIL.md"], overviewEnabled: false },
      }),
    );

    const config = loadCodeIntelligenceConfig(tmpDir, fixedSupiProjectTrust(false), tmpDir);
    expect(config.instructionFileNames).toEqual(["CLAUDE.md", "AGENTS.md"]);
    expect(config.overviewEnabled).toBe(true);
  });

  it("loads overviewEnabled false from project config", () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ "code-intelligence": { overviewEnabled: false } }),
    );

    expect(
      loadCodeIntelligenceConfig(tmpDir, fixedSupiProjectTrust(true), tmpDir).overviewEnabled,
    ).toBe(false);
  });

  it("lets the trusted project override the global overview setting", () => {
    const tmpDir = makeTempDir();
    const homeDir = makeTempDir();
    tempDirs.push(tmpDir, homeDir);

    // Global scope disables the overview; the trusted project re-enables it.
    fs.mkdirSync(path.join(homeDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".pi/agent/supi/config.json"),
      JSON.stringify({ "code-intelligence": { overviewEnabled: false } }),
    );
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ "code-intelligence": { overviewEnabled: true } }),
    );

    expect(
      loadCodeIntelligenceConfig(tmpDir, fixedSupiProjectTrust(true), homeDir).overviewEnabled,
    ).toBe(true);
  });

  it("applies a global overview override when the project has none", () => {
    const tmpDir = makeTempDir();
    const homeDir = makeTempDir();
    tempDirs.push(tmpDir, homeDir);
    fs.mkdirSync(path.join(homeDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".pi/agent/supi/config.json"),
      JSON.stringify({ "code-intelligence": { overviewEnabled: false } }),
    );

    expect(
      loadCodeIntelligenceConfig(tmpDir, fixedSupiProjectTrust(true), homeDir).overviewEnabled,
    ).toBe(false);
  });
});

describe("resolveOverviewEnabled", () => {
  function writeGlobal(homeDir: string, value: unknown): void {
    fs.mkdirSync(path.join(homeDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".pi/agent/supi/config.json"),
      JSON.stringify({ "code-intelligence": { overviewEnabled: value } }),
    );
  }

  function writeProject(cwd: string, value: unknown): void {
    fs.mkdirSync(path.join(cwd, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".pi/supi/config.json"),
      JSON.stringify({ "code-intelligence": { overviewEnabled: value } }),
    );
  }

  it("defaults to enabled", () => {
    const tmpDir = makeTempDir();
    const homeDir = makeTempDir();
    tempDirs.push(tmpDir, homeDir);
    expect(resolveOverviewEnabled(tmpDir, fixedSupiProjectTrust(true), homeDir)).toBe(true);
    expect(resolveOverviewEnabled(tmpDir, fixedSupiProjectTrust(false), homeDir)).toBe(true);
  });

  it("applies a trusted project override", () => {
    const tmpDir = makeTempDir();
    const homeDir = makeTempDir();
    tempDirs.push(tmpDir, homeDir);
    writeProject(tmpDir, false);
    expect(resolveOverviewEnabled(tmpDir, fixedSupiProjectTrust(true), homeDir)).toBe(false);
  });

  it("keeps the global value when an untrusted project overrides it", () => {
    const tmpDir = makeTempDir();
    const homeDir = makeTempDir();
    tempDirs.push(tmpDir, homeDir);
    writeGlobal(homeDir, false);
    writeProject(tmpDir, true);
    expect(resolveOverviewEnabled(tmpDir, fixedSupiProjectTrust(false), homeDir)).toBe(false);
  });

  it.each(["false", "true", 0, 1, {}, null])(
    "fails closed on a malformed project value %s",
    (malformed) => {
      const tmpDir = makeTempDir();
      const homeDir = makeTempDir();
      tempDirs.push(tmpDir, homeDir);
      writeProject(tmpDir, malformed);
      expect(resolveOverviewEnabled(tmpDir, fixedSupiProjectTrust(true), homeDir)).toBe(false);
    },
  );
});

describe("registerCodeIntelligenceSettings", () => {
  it("registers a code-intelligence settings section", () => {
    const pi = createPiMock();
    registerCodeIntelligenceSettings(pi);

    const module = collectModule(pi);

    expect(module).toMatchObject({ id: "code-intelligence", label: "Code Intelligence" });
  });

  it("reads instructionFileNames and overviewEnabled with the default source", async () => {
    const tmpDir = makeTempDir();
    const homeDir = makeTempDir();
    tempDirs.push(tmpDir, homeDir);
    const pi = createPiMock();
    registerCodeIntelligenceSettings(pi, homeDir);

    const module = collectModule(pi);
    const { rows: values } = await module.read({ scope: "project", cwd: tmpDir });

    expect(values).toHaveLength(3);
    expect(values[0]).toMatchObject({
      field: { kind: "stringList", key: "instructionFileNames" },
      source: "default",
    });
    expect(values[1]).toMatchObject({
      field: { kind: "boolean", key: "overviewEnabled" },
      source: "default",
    });
    expect(values[2]).toMatchObject({
      field: { kind: "stringList", key: "exclude" },
      source: "default",
    });
  });

  it("reports the removed exclusion setting while reading settings", async () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ lsp: { exclude: ["fixtures/"] } }),
    );
    markSupiProjectTrusted(tmpDir);
    const pi = createPiMock();
    registerCodeIntelligenceSettings(pi, tmpDir);
    const module = collectModule(pi);
    const ctx = makeCtx({ cwd: tmpDir, isProjectTrusted: () => true }) as never;

    await expect(module.read({ scope: "project", cwd: tmpDir, ctx })).rejects.toThrow(
      '"lsp.exclude" was removed',
    );
  });

  it("shows inherited and explicit exclusion sources", async () => {
    const tmpDir = makeTempDir();
    const homeDir = makeTempDir();
    tempDirs.push(tmpDir, homeDir);
    fs.mkdirSync(path.join(homeDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".pi/agent/supi/config.json"),
      JSON.stringify({ "code-intelligence": { exclude: ["generated/"] } }),
    );
    const pi = createPiMock();
    registerCodeIntelligenceSettings(pi, homeDir);
    const module = collectModule(pi);

    const inherited = await module.read({ scope: "project", cwd: tmpDir });
    expect(inherited.rows[2]).toMatchObject({
      field: { key: "exclude" },
      editValue: "generated/",
      source: "global",
    });

    await module.apply({
      scope: "project",
      cwd: tmpDir,
      fieldKey: "exclude",
      action: { kind: "set", value: "" },
    });
    const cleared = await module.read({ scope: "project", cwd: tmpDir });
    expect(cleared.rows[2]).toMatchObject({ field: { key: "exclude" }, source: "project" });

    await module.apply({
      scope: "project",
      cwd: tmpDir,
      fieldKey: "exclude",
      action: { kind: "unset" },
    });
    const reset = await module.read({ scope: "project", cwd: tmpDir });
    expect(reset.rows[2]).toMatchObject({ field: { key: "exclude" }, source: "global" });
  });

  it("shows the global overview setting source for project scope", async () => {
    const tmpDir = makeTempDir();
    const homeDir = makeTempDir();
    tempDirs.push(tmpDir, homeDir);
    fs.mkdirSync(path.join(homeDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".pi/agent/supi/config.json"),
      JSON.stringify({ "code-intelligence": { overviewEnabled: false } }),
    );

    const pi = createPiMock();
    registerCodeIntelligenceSettings(pi, homeDir);

    const module = collectModule(pi);
    const { rows: values } = await module.read({ scope: "project", cwd: tmpDir });

    expect(values[1]).toMatchObject({
      field: { kind: "boolean", key: "overviewEnabled" },
      source: "global",
    });
  });

  it("persists instructionFileNames through apply", async () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    const pi = createPiMock();
    registerCodeIntelligenceSettings(pi, tmpDir);

    const module = collectModule(pi);
    await module.apply({
      scope: "project",
      cwd: tmpDir,
      fieldKey: "instructionFileNames",
      action: { kind: "set", value: "RULES.md, NOTES.md" },
    });

    const raw = JSON.parse(fs.readFileSync(path.join(tmpDir, ".pi/supi/config.json"), "utf-8"));
    expect(raw["code-intelligence"].instructionFileNames).toEqual(["RULES.md", "NOTES.md"]);
  });

  it("persists overviewEnabled through apply", async () => {
    const tmpDir = makeTempDir();
    tempDirs.push(tmpDir);
    const pi = createPiMock();
    registerCodeIntelligenceSettings(pi, tmpDir);

    const module = collectModule(pi);
    await module.apply({
      scope: "project",
      cwd: tmpDir,
      fieldKey: "overviewEnabled",
      action: { kind: "set", value: "off" },
    });

    const raw = JSON.parse(fs.readFileSync(path.join(tmpDir, ".pi/supi/config.json"), "utf-8"));
    expect(raw["code-intelligence"].overviewEnabled).toBe(false);

    await module.apply({
      scope: "project",
      cwd: tmpDir,
      fieldKey: "overviewEnabled",
      action: { kind: "unset" },
    });
    const configPath = path.join(tmpDir, ".pi/supi/config.json");
    const cleared = fs.existsSync(configPath)
      ? JSON.parse(fs.readFileSync(configPath, "utf-8"))
      : {};
    expect(cleared["code-intelligence"]?.overviewEnabled).toBeUndefined();
  });
});
