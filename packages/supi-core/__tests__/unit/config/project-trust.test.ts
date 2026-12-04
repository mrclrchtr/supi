import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type ExtensionContext, ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isSupiProjectConfigTrusted } from "../../../src/config/project-trust.ts";

describe("isSupiProjectConfigTrusted", () => {
  let homeDir: string;
  let cwd: string;
  const ctx = (trusted: boolean) =>
    makeCtx({ cwd, isProjectTrusted: () => trusted }) as unknown as ExtensionContext;

  beforeEach(() => {
    homeDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-project-trust-test-")));
    cwd = path.join(homeDir, "work", "repo");
    fs.mkdirSync(path.join(cwd, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(path.join(cwd, ".pi", "supi", "config.json"), "{}");
  });

  afterEach(() => fs.rmSync(homeDir, { recursive: true, force: true }));

  it("rejects a project that Pi treats as trusted only because it has no Pi resources", () => {
    expect(isSupiProjectConfigTrusted(ctx(true), { homeDir })).toBe(false);
  });

  it("accepts a saved /trust decision for the project or an ancestor", () => {
    new ProjectTrustStore(path.join(homeDir, ".pi", "agent")).set(path.dirname(cwd), true);

    expect(isSupiProjectConfigTrusted(ctx(true), { homeDir })).toBe(true);
  });

  it("accepts a project whose Pi resources made Pi resolve trust", () => {
    fs.writeFileSync(path.join(cwd, ".pi", "settings.json"), "{}");

    expect(isSupiProjectConfigTrusted(ctx(true), { homeDir })).toBe(true);
  });

  it("rejects a project that Pi does not trust", () => {
    fs.writeFileSync(path.join(cwd, ".pi", "settings.json"), "{}");
    new ProjectTrustStore(path.join(homeDir, ".pi", "agent")).set(cwd, true);

    expect(isSupiProjectConfigTrusted(ctx(false), { homeDir })).toBe(false);
  });
});
