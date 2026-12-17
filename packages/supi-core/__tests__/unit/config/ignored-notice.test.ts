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
  let root: string;
  let cwd: string;
  let quietCwd: string;
  let agentDir: string;
  let sessionCounter = 0;
  const nextSessionId = () => `ignored-notice-session-${++sessionCounter}`;
  const ctx = (sessionId: string, overrides: Record<string, unknown> = {}) =>
    makeCtx({
      cwd,
      hasUI: true,
      mode: "tui",
      isProjectTrusted: () => true,
      sessionManager: { getSessionId: () => sessionId },
      ...overrides,
    }) as unknown as ExtensionContext;

  const blockMigrationAdvisory = () => {
    const activePath = path.join(agentDir, "supi", "config.json");
    fs.mkdirSync(path.dirname(activePath), { recursive: true });
    fs.writeFileSync(activePath, "{}\n");
  };

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-ignored-notice-")));
    cwd = path.join(root, "repo");
    quietCwd = path.join(root, "quiet-repo");
    agentDir = path.join(root, ".pi", "agent");
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(quietCwd, { recursive: true });
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
    // An existing active global config keeps the migration advisory from inspecting the host's
    // default ~/.pi/agent legacy path while these tests use a custom agent directory.
    blockMigrationAdvisory();
    const project = { scope: "project" as const, cwd };
    writeSupiConfig({ ...project, section: "notice-test-a" }, { command: "x", display: false });
    writeSupiConfig({ ...project, section: "notice-test-b" }, { model: "a/b" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("names the ignored keys of every package once per session", () => {
    const sessionId = nextSessionId();
    const first = ctx(sessionId);
    const sameSession = ctx(sessionId);
    notifyIgnoredSupiProjectSettings(first);
    notifyIgnoredSupiProjectSettings(sameSession);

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
    new ProjectTrustStore(agentDir).set(cwd, true);
    const trusted = ctx(nextSessionId());

    notifyIgnoredSupiProjectSettings(trusted);

    expect(trusted.ui.notify).not.toHaveBeenCalled();
  });

  it("preserves the project warning in RPC mode", () => {
    const rpc = ctx(nextSessionId(), {
      mode: "rpc",
      isProjectTrusted: () => false,
    });

    notifyIgnoredSupiProjectSettings(rpc);

    expect(rpc.ui.notify).toHaveBeenCalledOnce();
    const [message, level] = vi.mocked(rpc.ui.notify).mock.calls[0] ?? [];
    expect(level).toBe("warning");
    expect(message).toContain("notice-test-a.command");
  });

  it("does nothing without a UI", () => {
    const headless = ctx(nextSessionId(), { hasUI: false, mode: "print" });

    notifyIgnoredSupiProjectSettings(headless);

    expect(headless.ui.notify).not.toHaveBeenCalled();
  });

  it("stays quiet when nothing applies", () => {
    const quiet = ctx(nextSessionId(), { cwd: quietCwd });

    notifyIgnoredSupiProjectSettings(quiet);

    expect(quiet.ui.notify).not.toHaveBeenCalled();
  });
});
