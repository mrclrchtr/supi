import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BASH_TIMEOUT_DEFAULTS, loadBashTimeoutConfig } from "../../src/bash-timeout.ts";
import { UNTRUSTED_SUPI_PROJECT } from "../../src/config/project-trust.ts";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "supi-bash-timeout-config-test-"));
}

describe("loadBashTimeoutConfig", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTempDir();
    vi.stubEnv("PI_CODING_AGENT_DIR", path.join(tmpDir, ".pi", "agent"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns defaults when no config exists", () => {
    const config = loadBashTimeoutConfig(tmpDir, UNTRUSTED_SUPI_PROJECT);
    expect(config).toEqual(BASH_TIMEOUT_DEFAULTS);
  });

  it("loads configured global value", () => {
    const globalDir = path.join(tmpDir, ".pi/agent/supi");
    fs.mkdirSync(globalDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalDir, "config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 300 } }),
    );

    const config = loadBashTimeoutConfig(tmpDir, UNTRUSTED_SUPI_PROJECT);
    expect(config.defaultTimeout).toBe(300);
  });

  it("loads configured project value", () => {
    const projectDir = path.join(tmpDir, ".pi/supi");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 60 } }),
    );

    const config = loadBashTimeoutConfig(tmpDir, UNTRUSTED_SUPI_PROJECT);
    expect(config.defaultTimeout).toBe(60);
  });

  it("merges project config overriding global", () => {
    const globalDir = path.join(tmpDir, ".pi/agent/supi");
    fs.mkdirSync(globalDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalDir, "config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 300 } }),
    );

    const projectDir = path.join(tmpDir, ".pi/supi");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 60 } }),
    );

    const config = loadBashTimeoutConfig(tmpDir, UNTRUSTED_SUPI_PROJECT);
    expect(config.defaultTimeout).toBe(60);
  });

  it("falls back to default for non-numeric value", () => {
    const globalDir = path.join(tmpDir, ".pi/agent/supi");
    fs.mkdirSync(globalDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalDir, "config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: "not-a-number" } }),
    );

    const config = loadBashTimeoutConfig(tmpDir, UNTRUSTED_SUPI_PROJECT);
    expect(config.defaultTimeout).toBe(BASH_TIMEOUT_DEFAULTS.defaultTimeout);
  });

  it("falls back to default for zero value", () => {
    const globalDir = path.join(tmpDir, ".pi/agent/supi");
    fs.mkdirSync(globalDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalDir, "config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 0 } }),
    );

    const config = loadBashTimeoutConfig(tmpDir, UNTRUSTED_SUPI_PROJECT);
    expect(config.defaultTimeout).toBe(BASH_TIMEOUT_DEFAULTS.defaultTimeout);
  });

  it("falls back to default for negative value", () => {
    const globalDir = path.join(tmpDir, ".pi/agent/supi");
    fs.mkdirSync(globalDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalDir, "config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: -10 } }),
    );

    const config = loadBashTimeoutConfig(tmpDir, UNTRUSTED_SUPI_PROJECT);
    expect(config.defaultTimeout).toBe(BASH_TIMEOUT_DEFAULTS.defaultTimeout);
  });
});
