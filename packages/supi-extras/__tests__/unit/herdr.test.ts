import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import herdr, { formatTabLabel } from "../../src/herdr.ts";

interface FakeTab {
  tab_id: string;
  workspace_id: string;
  label: string;
}

/** A minimal stand-in for the `herdr` CLI: one pane in tab `w1:t2`, Herdr's JSON shapes. */
function createFakeHerdr(options: { label?: string; plugins?: string[]; missing?: boolean } = {}) {
  const tabs: FakeTab[] = [
    { tab_id: "w0:t1", workspace_id: "w0", label: "1" },
    { tab_id: "w1:t1", workspace_id: "w1", label: "1" },
    { tab_id: "w1:t2", workspace_id: "w1", label: options.label ?? "2" },
  ];
  const state = { displayAgent: undefined as string | undefined, renames: [] as string[] };
  const ok = (result: unknown) => ({
    code: 0,
    stdout: JSON.stringify({ result }),
    stderr: "",
    killed: false,
  });
  const findTab = (id: string | undefined) => tabs.find((tab) => tab.tab_id === id);
  const commands: Record<string, (rest: string[], args: string[]) => unknown> = {
    "pane get": () => ok({ pane: { tab_id: "w1:t2", workspace_id: "w1" } }),
    "tab get": ([id]) => ok({ tab: findTab(id) }),
    "tab list": () => ok({ tabs }),
    "plugin list": () =>
      ok({ plugins: (options.plugins ?? []).map((id) => ({ id, enabled: true })) }),
    "tab rename": ([id, label = ""]) => {
      const tab = findTab(id);
      if (tab) tab.label = label;
      state.renames.push(label);
      return ok({ tab });
    },
    "pane report-metadata": (_rest, args) => {
      const index = args.indexOf("--display-agent");
      if (index === -1 && !args.includes("--clear-display-agent")) throw new Error("bad report");
      state.displayAgent = index === -1 ? undefined : args[index + 1];
      return { code: 0, stdout: "", stderr: "", killed: false };
    },
  };
  const exec = vi.fn(async (_bin: string, args: string[]) => {
    if (options.missing) {
      return { code: 1, stdout: "", stderr: "spawn herdr ENOENT", killed: false };
    }
    const [group, command, ...rest] = args;
    const handler = commands[`${group} ${command}`];
    if (!handler) return { code: 2, stdout: "", stderr: "unknown command", killed: false };
    return handler(rest, args);
  });
  const label = () => tabs[2]?.label;
  return { exec, state, label };
}

/** Wait until queued fire-and-forget CLI calls have settled. */
async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
}

function setup(
  fake: ReturnType<typeof createFakeHerdr>,
  options: { mode?: string; name?: string } = {},
) {
  const pi = createPiMock();
  pi.exec = fake.exec as unknown as typeof pi.exec;
  herdr(pi as unknown as Parameters<typeof herdr>[0]);
  let name = options.name;
  const ctx = makeCtx({ mode: options.mode ?? "tui" });
  Object.assign(ctx.sessionManager, { getSessionName: () => name });
  const fire = async (event: string, payload: unknown = {}) => {
    for (const handler of pi.getHandlers(event)) {
      await (handler as (...args: unknown[]) => unknown)(payload, ctx);
    }
  };
  const rename = async (next: string) => {
    name = next;
    await fire("session_info_changed", { name: next });
    await settle();
  };
  return { pi, ctx, fire, rename };
}

describe("herdr extension", () => {
  beforeEach(() => {
    vi.stubEnv("HERDR_ENV", "1");
    vi.stubEnv("HERDR_PANE_ID", "w1:p3");
    vi.stubEnv("HERDR_BIN_PATH", "/opt/herdr");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("truncates long tab labels to 30 characters with an ellipsis", () => {
    expect(formatTabLabel("fix-login")).toBe("π fix-login");
    const label = formatTabLabel("a-very-long-session-name-for-the-login-fix");
    expect(Array.from(label)).toHaveLength(30);
    expect(label).toBe("π a-very-long-session-name-fo…");
  });

  it("names the tab and sidebar agent after the session and follows /name", async () => {
    const fake = createFakeHerdr();
    const { fire, rename } = setup(fake, { name: "start" });

    await fire("session_start", { reason: "startup" });
    await settle();
    expect(fake.label()).toBe("π start");
    expect(fake.state.displayAgent).toBe("pi: start");

    await rename("fix-login");
    expect(fake.label()).toBe("π fix-login");
    expect(fake.state.displayAgent).toBe("pi: fix-login");
    expect(fake.exec.mock.calls.every(([bin]) => bin === "/opt/herdr")).toBe(true);
  });

  it("never changes a tab label the user set by hand", async () => {
    const fake = createFakeHerdr({ label: "backend" });
    const { fire, rename } = setup(fake);

    await fire("session_start", { reason: "startup" });
    await rename("fix-login");
    await fire("session_shutdown", { reason: "quit" });

    expect(fake.label()).toBe("backend");
    expect(fake.state.renames).toEqual([]);
    expect(fake.state.displayAgent).toBe("pi: fix-login");
  });

  it("names the tab after the directory until the session is named, without a sidebar agent", async () => {
    const fake = createFakeHerdr();
    fake.state.displayAgent = "pi: stale";
    const { fire, rename } = setup(fake);

    await fire("session_start", { reason: "startup" });
    await settle();
    // makeCtx runs in /project.
    expect(fake.label()).toBe("π project");
    expect(fake.state.displayAgent).toBeUndefined();

    await rename("fix-login");
    expect(fake.label()).toBe("π fix-login");

    await fire("session_shutdown", { reason: "quit" });
    expect(fake.label()).toBe("2");
  });

  it("resets an owned label to the tab position on quit only", async () => {
    const reloaded = createFakeHerdr();
    const reloadSession = setup(reloaded, { name: "fix-login" });
    await reloadSession.fire("session_start", { reason: "startup" });
    await settle();
    await reloadSession.fire("session_shutdown", { reason: "reload" });
    await settle();
    expect(reloaded.label()).toBe("π fix-login");

    const quit = createFakeHerdr();
    const quitSession = setup(quit, { name: "fix-login" });
    await quitSession.fire("session_start", { reason: "startup" });
    await settle();
    await quitSession.fire("session_shutdown", { reason: "quit" });
    // Second tab of workspace w1; the tab of w0 does not count.
    expect(quit.label()).toBe("2");
  });

  it("relabels a tab that a previous Pi process named", async () => {
    const fake = createFakeHerdr({ label: "π old-session" });
    const { fire, rename } = setup(fake);

    await fire("session_start", { reason: "startup" });
    await rename("next-task");

    expect(fake.label()).toBe("π next-task");
  });

  it("leaves tab naming to the herdr.auto-title plugin when it is installed", async () => {
    const fake = createFakeHerdr({ plugins: ["herdr.auto-title"] });
    const { fire } = setup(fake, { name: "fix-login" });

    await fire("session_start", { reason: "startup" });
    await settle();

    expect(fake.label()).toBe("2");
    expect(fake.state.displayAgent).toBe("pi: fix-login");
  });

  it("marks every dialog as blocked through herdr:blocked, pairing each activation", async () => {
    const fake = createFakeHerdr();
    const { pi, fire } = setup(fake);
    const events: unknown[] = [];
    pi.events.on("herdr:blocked", (data) => events.push(data));

    await fire("session_start", { reason: "startup" });
    await fire("ui_prompt_end");
    await fire("ui_prompt_start", { kind: "select", title: "Pick a model" });
    await fire("ui_prompt_end");
    await fire("ui_prompt_start", { kind: "custom" });
    await fire("session_shutdown", { reason: "reload" });

    expect(events).toEqual([
      { active: true, label: "Pick a model" },
      { active: false },
      { active: true, label: undefined },
      { active: false },
    ]);
  });

  it("keeps running with one warning when the herdr CLI is missing", async () => {
    const fake = createFakeHerdr({ missing: true });
    const { ctx, fire, rename } = setup(fake, { name: "fix-login" });

    await fire("session_start", { reason: "startup" });
    await settle();
    await rename("second");
    await fire("session_shutdown", { reason: "quit" });

    expect(ctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("ENOENT"), "warning");
  });

  it("does nothing outside the TUI", async () => {
    const fake = createFakeHerdr();
    const { pi, fire } = setup(fake, { mode: "rpc", name: "fix-login" });
    const events: unknown[] = [];
    pi.events.on("herdr:blocked", (data) => events.push(data));

    await fire("session_start", { reason: "startup" });
    await fire("ui_prompt_start", { kind: "select", title: "Pick" });
    await fire("session_shutdown", { reason: "quit" });

    expect(fake.exec).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it("ignores Herdr TUI variables that leaked into a Herdr app terminal", async () => {
    // Starting the Herdr app from a Herdr TUI shell hands HERDR_* to every app terminal.
    vi.stubEnv("HC_TERMINAL_ID", "t5");
    vi.stubEnv("TERM_PROGRAM", "ghostty");
    vi.stubEnv("TMUX", "");
    const fake = createFakeHerdr();
    const { pi, fire, rename } = setup(fake, { name: "fix-login" });
    const events: unknown[] = [];
    pi.events.on("herdr:blocked", (data) => events.push(data));

    await fire("session_start", { reason: "startup" });
    await rename("other");
    await fire("ui_prompt_start", { kind: "select", title: "Pick" });
    await fire("session_shutdown", { reason: "quit" });

    expect(fake.exec).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });
});
