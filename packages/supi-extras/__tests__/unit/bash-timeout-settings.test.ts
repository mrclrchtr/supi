import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { SettingsModule } from "@mrclrchtr/supi-core/settings";
import { SUPI_SETTINGS_COLLECT_EVENT } from "@mrclrchtr/supi-core/settings";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { registerBashTimeoutSettings } from "../../src/bash-timeout-settings.ts";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "bash-timeout-settings-test-"));
}

function collect(pi: ExtensionAPI): SettingsModule {
  let captured: SettingsModule | undefined;
  pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, {
    add(module: SettingsModule) {
      captured = module;
    },
  });
  return captured!;
}

const testFiles: string[] = [];

afterEach(() => {
  for (const d of testFiles) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      /* ok */
    }
  }
  testFiles.length = 0;
});

describe("registerBashTimeoutSettings", () => {
  it("registers a bash-timeout settings section", () => {
    const pi = createPiMock();
    registerBashTimeoutSettings(pi);
    const module = collect(pi);
    expect(module).toMatchObject({ id: "bash-timeout", label: "Bash Timeout" });
  });

  it("read returns one field value with default source", async () => {
    const pi = createPiMock();
    registerBashTimeoutSettings(pi);
    const module = collect(pi);
    const { rows: values } = await module.read({ scope: "project", cwd: "/tmp" });

    expect(values).toHaveLength(1);
    expect(values[0]).toMatchObject({
      field: { kind: "number", key: "defaultTimeout", label: "Default Timeout" },
      source: "default",
    });
  });

  it("read uses the selected scope instead of merged effective config", async () => {
    const tmpDir = makeTempDir();
    testFiles.push(tmpDir);

    fs.mkdirSync(path.join(tmpDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/agent/supi/config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 300 } }),
    );

    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 60 } }),
    );

    const pi = createPiMock();
    registerBashTimeoutSettings(pi, tmpDir);
    const module = collect(pi);

    const { rows: globalValues } = await module.read({ scope: "global", cwd: tmpDir });
    const { rows: projectValues } = await module.read({ scope: "project", cwd: tmpDir });

    expect(globalValues[0]?.source).toBe("global");
    expect(globalValues[0]?.displayValue).toContain("300");
    expect(projectValues[0]?.source).toBe("project");
    expect(projectValues[0]?.displayValue).toContain("60");
  });

  it("project scope falls back to defaults when only global config exists", async () => {
    const tmpDir = makeTempDir();
    testFiles.push(tmpDir);

    fs.mkdirSync(path.join(tmpDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/agent/supi/config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 300 } }),
    );

    const pi = createPiMock();
    registerBashTimeoutSettings(pi, tmpDir);
    const module = collect(pi);
    const { rows: projectValues } = await module.read({ scope: "project", cwd: tmpDir });

    expect(projectValues[0]?.source).toBe("global");
    expect(projectValues[0]?.displayValue).toContain("300");
  });

  it("apply writes a numeric value", async () => {
    const tmpDir = makeTempDir();
    testFiles.push(tmpDir);

    const pi = createPiMock();
    registerBashTimeoutSettings(pi, tmpDir);
    const module = collect(pi);
    await module.apply({
      scope: "global",
      cwd: tmpDir,
      fieldKey: "defaultTimeout",
      action: { kind: "set", value: "300" },
    });

    const config = JSON.parse(
      fs.readFileSync(path.join(tmpDir, ".pi/agent/supi/config.json"), "utf-8"),
    );
    expect(config["bash-timeout"].defaultTimeout).toBe(300);
  });
});
