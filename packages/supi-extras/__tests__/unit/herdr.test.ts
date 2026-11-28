import {
  AGENT_RUNS_WORKING_EVENT,
  WAITING_UI_END_EVENT,
  WAITING_UI_START_EVENT,
} from "@mrclrchtr/supi-core/session";
import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import herdr, { formatSidebarTokens, formatTabLabel } from "../../src/herdr.ts";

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
  const state = {
    displayAgent: undefined as string | undefined,
    tokens: {} as Record<string, string>,
    renames: [] as string[],
    metadataReports: 0,
    stateLabels: undefined as Record<string, string> | undefined,
  };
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
      if (args[args.indexOf("--source") + 1] === "supi:pi:agent-runs") {
        const labels = args.flatMap((arg, i) =>
          args[i - 1] === "--state-label" ? [arg.split("=", 2) as [string, string]] : [],
        );
        if (!labels.length && !args.includes("--clear-state-labels")) throw new Error("bad report");
        state.stateLabels = labels.length ? Object.fromEntries(labels) : undefined;
        return { code: 0, stdout: "", stderr: "", killed: false };
      }
      state.metadataReports += 1;
      args.forEach((arg, i) => {
        const value = args[i + 1] ?? "";
        if (arg === "--display-agent") state.displayAgent = value;
        if (arg === "--clear-display-agent") state.displayAgent = undefined;
        if (arg === "--clear-token") delete state.tokens[value];
        if (arg === "--token") {
          const [key = "", ...rest] = value.split("=");
          state.tokens[key] = rest.join("=");
        }
      });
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
  const usage = { thinking: "off", percent: null as number | null, entries: [] as unknown[] };
  Object.assign(pi, { getThinkingLevel: () => usage.thinking });
  herdr(pi as unknown as Parameters<typeof herdr>[0]);
  let name = options.name;
  const ctx = makeCtx({
    mode: options.mode ?? "tui",
    getContextUsage: () => ({ tokens: null, contextWindow: 200_000, percent: usage.percent }),
  });
  Object.assign(ctx.sessionManager, {
    getSessionName: () => name,
    getEntries: () => usage.entries,
  });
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
  return { pi, ctx, fire, rename, usage };
}

function assistantEntry(cost: number) {
  return {
    type: "message",
    message: { role: "assistant", usage: { input: 1, output: 1, cost: { total: cost } } },
  };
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

  it("formats sidebar tokens and leaves unknown or zero values out", () => {
    expect(
      formatSidebarTokens({
        modelId: "claude-opus-5-5",
        thinkingLevel: "high",
        contextPercent: 41.6,
        cost: 1.834,
      }),
    ).toEqual({ model: "claude-opus-5-5", thinking: "high", ctx: "42%", cost: "1.83" });
    expect(
      formatSidebarTokens({
        modelId: "gpt-4",
        thinkingLevel: "off",
        contextPercent: null,
        cost: 0,
      }),
    ).toEqual({ model: "gpt-4", thinking: undefined, ctx: undefined, cost: undefined });
  });

  it("reports model, thinking, context, and cost tokens after each turn without touching the tab", async () => {
    const fake = createFakeHerdr();
    const { fire, usage } = setup(fake, { name: "fix-login" });

    await fire("session_start", { reason: "startup" });
    await settle();
    expect(fake.state.tokens).toEqual({ model: "gpt-4" });

    const tabCalls = () => fake.exec.mock.calls.filter(([, args]) => args[0] === "tab").length;
    const tabCallsAfterStart = tabCalls();
    usage.thinking = "high";
    usage.percent = 12.4;
    usage.entries = [assistantEntry(0.5), assistantEntry(0.75)];
    await fire("turn_end");
    await settle();
    expect(fake.state.tokens).toEqual({
      model: "gpt-4",
      thinking: "high",
      ctx: "12%",
      cost: "1.25",
    });
    expect(fake.state.displayAgent).toBe("pi: fix-login");
    expect(tabCalls()).toBe(tabCallsAfterStart);

    // Unchanged values send nothing.
    const reports = fake.state.metadataReports;
    await fire("turn_end");
    await settle();
    expect(fake.state.metadataReports).toBe(reports);

    await fire("session_shutdown", { reason: "quit" });
    expect(fake.state.tokens).toEqual({});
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

  it("marks waiting dialogs as blocked through herdr:blocked, pairing each activation", async () => {
    const fake = createFakeHerdr();
    const { pi, fire } = setup(fake);
    const events: unknown[] = [];
    pi.events.on("herdr:blocked", (data) => events.push(data));

    await fire("session_start", { reason: "startup" });
    await fire("ui_prompt_end");
    await fire("ui_prompt_start", { kind: "select", title: "Pick a model" });
    await fire("ui_prompt_end");
    await fire("ui_prompt_start", { kind: "confirm", title: "Delete?" });
    await fire("session_shutdown", { reason: "reload" });

    expect(events).toEqual([
      { active: true, label: "Pick a model" },
      { active: false },
      { active: true, label: "Delete?" },
      { active: false },
    ]);
  });

  it("marks a custom screen as blocked only while it announces a wait for the user", async () => {
    const fake = createFakeHerdr();
    const { pi, fire } = setup(fake);
    const events: unknown[] = [];
    pi.events.on("herdr:blocked", (data) => events.push(data));

    await fire("session_start", { reason: "startup" });
    // A viewer such as /agents or a loader is a custom screen that does not wait for the user.
    await fire("ui_prompt_start", { kind: "custom" });
    await fire("ui_prompt_end");
    // Pi coalesces nested prompts, so a form opened over a viewer reports no ui_prompt_start.
    await fire("ui_prompt_start", { kind: "custom" });
    pi.events.emit(WAITING_UI_START_EVENT, { source: "supi-ask-user", label: "Answer" });
    pi.events.emit(WAITING_UI_END_EVENT, { source: "supi-ask-user", label: "Answer" });
    await fire("ui_prompt_end");
    pi.events.emit(WAITING_UI_START_EVENT, { source: "supi-prompt-improver", label: "Review" });
    await fire("session_shutdown", { reason: "reload" });

    expect(events).toEqual([
      { active: true, label: "Answer" },
      { active: false },
      { active: true, label: "Review" },
      { active: false },
    ]);
  });

  it("shows working Agent Runs in the idle and done labels and clears them on quit", async () => {
    const fake = createFakeHerdr();
    fake.state.stateLabels = { idle: "idle · 3 agent runs" };
    const { pi, fire } = setup(fake);

    await fire("session_start", { reason: "startup" });
    await settle();
    // Labels a previous Pi process left are cleared.
    expect(fake.state.stateLabels).toBeUndefined();

    pi.events.emit(AGENT_RUNS_WORKING_EVENT, { source: "supi-agent-runtime", working: 1 });
    pi.events.emit(AGENT_RUNS_WORKING_EVENT, { source: "supi-agent-runtime", working: 2 });
    await settle();
    expect(fake.state.stateLabels).toEqual({
      idle: "idle · 2 agent runs",
      done: "done · 2 agent runs",
    });

    pi.events.emit(AGENT_RUNS_WORKING_EVENT, { source: "supi-agent-runtime", working: 1 });
    await settle();
    expect(fake.state.stateLabels?.idle).toBe("idle · 1 agent run");

    await fire("session_shutdown", { reason: "quit" });
    expect(fake.state.stateLabels).toBeUndefined();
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
