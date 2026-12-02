import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type SettingsModule, SUPI_SETTINGS_COLLECT_EVENT } from "@mrclrchtr/supi-core/settings";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { registerContextSettings } from "../../src/settings-registration.ts";

function collectSettings(pi: ReturnType<typeof createPiMock>): SettingsModule {
  let module: SettingsModule | undefined;
  pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, {
    add: (candidate: SettingsModule) => {
      module = candidate;
    },
  });
  if (!module) throw new Error("Context settings were not registered");
  return module;
}

describe("Context settings", () => {
  const tempDirectories: string[] = [];

  afterEach(() => {
    for (const directory of tempDirectories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("toggles context_report in the running session without /reload", async () => {
    const homeDir = mkdtempSync(join(tmpdir(), "supi-context-home-"));
    const cwd = mkdtempSync(join(tmpdir(), "supi-context-project-"));
    tempDirectories.push(homeDir, cwd);
    const pi = createPiMock();
    registerContextSettings(pi as never, homeDir);
    const module = collectSettings(pi);
    pi.setActiveTools(["read"]);

    await module.apply({
      scope: "project",
      cwd,
      fieldKey: "agentToolEnabled",
      action: { kind: "set", value: "on" },
    });
    expect(pi.getActiveTools()).toEqual(["read", "context_report"]);

    await module.apply({
      scope: "project",
      cwd,
      fieldKey: "agentToolEnabled",
      action: { kind: "unset" },
    });
    expect(pi.getActiveTools()).toEqual(["read"]);
  });
});
