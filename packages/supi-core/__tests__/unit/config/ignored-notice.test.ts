import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type ExtensionContext, ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeSupiConfig } from "../../../src/config/config.ts";
import { notifyIgnoredSupiProjectSettings } from "../../../src/config/ignored-notice.ts";
import { defineSupiConfigSection } from "../../../src/config/sections.ts";

defineSupiConfigSection({
  section: "notice-test-a",
  defaults: { command: "", display: true },
  trustExemptKeys: ["display"],
});
defineSupiConfigSection({
  section: "notice-test-b",
  defaults: { model: "disabled" },
  trustExemptKeys: [],
});

describe("notifyIgnoredSupiProjectSettings", () => {
  let homeDir: string;
  let cwd: string;
  const ctx = (sessionId: string, trusted = true) =>
    makeCtx({
      cwd,
      hasUI: true,
      isProjectTrusted: () => trusted,
      sessionManager: { getSessionId: () => sessionId },
    }) as unknown as ExtensionContext;

  beforeEach(() => {
    homeDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-ignored-notice-")));
    cwd = path.join(homeDir, "repo");
    fs.mkdirSync(cwd, { recursive: true });
    const project = { scope: "project" as const, cwd };
    writeSupiConfig({ ...project, section: "notice-test-a" }, { command: "x", display: false });
    writeSupiConfig({ ...project, section: "notice-test-b" }, { model: "a/b" });
  });

  afterEach(() => fs.rmSync(homeDir, { recursive: true, force: true }));

  it("names the ignored keys of every package once per session", () => {
    const first = ctx("session-1");
    const sameSession = ctx("session-1");
    notifyIgnoredSupiProjectSettings(first, { homeDir });
    notifyIgnoredSupiProjectSettings(sameSession, { homeDir });

    expect(first.ui.notify).toHaveBeenCalledOnce();
    expect(sameSession.ui.notify).not.toHaveBeenCalled();
    const [message, level] = vi.mocked(first.ui.notify).mock.calls[0] ?? [];
    expect(level).toBe("warning");
    expect(message).toContain("notice-test-a.command");
    expect(message).toContain("notice-test-b.model");
    expect(message).not.toContain("notice-test-a.display");
    expect(message).toContain("/trust");
  });

  it("stays quiet after a saved trust decision", () => {
    new ProjectTrustStore(path.join(homeDir, ".pi", "agent")).set(cwd, true);
    const trusted = ctx("session-2");

    notifyIgnoredSupiProjectSettings(trusted, { homeDir });

    expect(trusted.ui.notify).not.toHaveBeenCalled();
  });
});
