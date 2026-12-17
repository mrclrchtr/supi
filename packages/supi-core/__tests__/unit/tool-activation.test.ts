import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixedSupiProjectTrust } from "../../src/config/project-trust.ts";
import {
  clearToolActivations,
  getToolActivation,
  setToolsActive,
} from "../../src/tool-activation.ts";

function createPi(): { getActiveTools(): string[]; setActiveTools(names: string[]): void } {
  let active: string[] = [];
  return {
    getActiveTools: () => active,
    setActiveTools: (names) => {
      active = names;
    },
  };
}

function writeConfig(file: string, config: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config));
}

describe("setToolsActive", () => {
  let rootDir: string;
  let cwd: string;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "supi-tool-activation-root-"));
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "supi-tool-activation-cwd-"));
    vi.stubEnv("PI_CODING_AGENT_DIR", path.join(rootDir, ".pi", "agent"));
    clearToolActivations();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    clearToolActivations();
    fs.rmSync(rootDir, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  const cause = (key: string, projectTrusted = true) => ({
    owner: "supi-debug",
    setting: {
      section: "debug",
      key,
      cwd,
      trust: fixedSupiProjectTrust(projectTrusted),
    },
  });

  it("records the setting and the scope that supplied it for each name", () => {
    writeConfig(path.join(rootDir, ".pi/agent/supi/config.json"), {
      debug: { globalKey: true, sharedKey: true },
    });
    writeConfig(path.join(cwd, ".pi/supi/config.json"), { debug: { sharedKey: true } });
    const pi = createPi();

    setToolsActive(pi, ["a", "b"], true, [
      cause("sharedKey"),
      cause("globalKey"),
      cause("unsetKey"),
    ]);
    setToolsActive(pi, ["c"], true, cause("sharedKey", false));

    const causes = [
      { owner: "supi-debug", setting: "debug.sharedKey", scope: "project" },
      { owner: "supi-debug", setting: "debug.globalKey", scope: "global" },
      { owner: "supi-debug", setting: "debug.unsetKey", scope: "default" },
    ];
    expect(getToolActivation("a")).toEqual({ active: true, causes });
    expect(getToolActivation("b")).toEqual({ active: true, causes });
    // An untrusted project config does not apply, so the global value decides.
    expect(getToolActivation("c")?.causes[0].scope).toBe("global");
    expect(pi.getActiveTools()).toEqual(expect.arrayContaining(["a", "b", "c"]));
  });

  it("records the last decision, including deactivation, and nothing without a cause", () => {
    const pi = createPi();

    setToolsActive(pi, ["a"], true, { owner: "supi-agent" });
    setToolsActive(pi, ["a"], false, cause("off"));
    setToolsActive(pi, ["b"], true);

    expect(getToolActivation("a")).toEqual({
      active: false,
      causes: [{ owner: "supi-debug", setting: "debug.off", scope: "default" }],
    });
    expect(getToolActivation("b")).toBeUndefined();
    expect(pi.getActiveTools()).not.toContain("a");
  });
});
