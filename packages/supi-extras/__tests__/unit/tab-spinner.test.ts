import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import tabSpinner from "../../src/tab-spinner.ts";

describe("tabSpinner extension", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows spinner during agent_start and ✓ on agent_settled", async () => {
    const pi = createPiMock({ sessionName: "my-project" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    // Capture setTitle calls
    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/home/projects/foo",
      ui: {
        setStatus: vi.fn(),
        notify: vi.fn(),
        setTitle: (title: string) => {
          titles.push(title);
        },
        setWidget: vi.fn(),
        removeWidget: vi.fn(),
        getEditorText: vi.fn(() => ""),
        setEditorText: vi.fn(),
        input: vi.fn(async () => undefined),
        custom: vi.fn(async () => null),
        theme: {
          accent: "cyan",
          dim: "gray",
          error: "red",
          warning: "yellow",
          success: "green",
          fg: (_color: string, text: string) => text,
          bg: (_color: string, text: string) => text,
          bold: (text: string) => text,
        },
      },
    });

    // Fire session_start so the session name tracker (and rememberContext) initialise
    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }

    const agStart = pi.handlers.get("agent_start")?.[0] as (
      event: unknown,
      context: unknown,
    ) => Promise<unknown>;
    const agSettled = pi.handlers.get("agent_settled")?.[0] as (
      event: unknown,
      context: unknown,
    ) => Promise<unknown>;
    expect(agStart).toBeDefined();
    expect(agSettled).toBeDefined();

    // Start the agent
    await agStart({}, ctx);

    // Advance timers to trigger one spinner tick
    vi.advanceTimersByTime(80);
    expect(titles.length).toBeGreaterThanOrEqual(1);
    const spinnerTitle = titles[titles.length - 1];
    expect(spinnerTitle).toBe("⠋ π - my-project - foo");

    // Settle the agent — done state is deferred briefly to avoid retry flicker
    await agSettled({}, ctx);
    expect(titles[titles.length - 1]).toBe("⠋ π - my-project - foo");
    vi.advanceTimersByTime(200);
    expect(titles[titles.length - 1]).toBe("✓ π - my-project - foo");
  });

  it("reacts to supi:working:start and supi:working:end events after session_start", async () => {
    const pi = createPiMock({ sessionName: "ws" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: {
        setStatus: vi.fn(),
        notify: vi.fn(),
        setTitle: (title: string) => {
          titles.push(title);
        },
        setWidget: vi.fn(),
        removeWidget: vi.fn(),
        getEditorText: vi.fn(() => ""),
        setEditorText: vi.fn(),
        input: vi.fn(async () => undefined),
        custom: vi.fn(async () => null),
        theme: {
          accent: "cyan",
          dim: "gray",
          error: "red",
          warning: "yellow",
          success: "green",
          fg: (_color: string, text: string) => text,
          bg: (_color: string, text: string) => text,
          bold: (text: string) => text,
        },
      },
    });

    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }

    pi.events.emit("supi:working:start", { source: "supi-review" });
    vi.advanceTimersByTime(80);
    expect(titles.length).toBeGreaterThanOrEqual(1);
    const spinnerTitle = titles[titles.length - 1];
    expect(spinnerTitle).toBe("⠋ π - ws - tmp");

    pi.events.emit("supi:working:end", { source: "supi-review" });
    expect(titles[titles.length - 1]).toBe("π - ws - tmp");
  });

  it("stops spinner on session_shutdown", async () => {
    const pi = createPiMock();
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: {
        setStatus: vi.fn(),
        notify: vi.fn(),
        setTitle: (title: string) => {
          titles.push(title);
        },
        setWidget: vi.fn(),
        removeWidget: vi.fn(),
        getEditorText: vi.fn(() => ""),
        setEditorText: vi.fn(),
        input: vi.fn(async () => undefined),
        custom: vi.fn(async () => null),
        theme: {
          accent: "cyan",
          dim: "gray",
          error: "red",
          warning: "yellow",
          success: "green",
          fg: (_color: string, text: string) => text,
          bg: (_color: string, text: string) => text,
          bold: (text: string) => text,
        },
      },
    });

    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }

    const agStart = pi.handlers.get("agent_start")?.[0] as (
      event: unknown,
      context: unknown,
    ) => Promise<unknown>;
    expect(agStart).toBeDefined();

    await agStart({}, ctx);
    vi.advanceTimersByTime(80);
    expect(titles.length).toBeGreaterThanOrEqual(1);

    // Shutdown calls stop() which clears the spinner and shows the base title.
    // Fire all session_shutdown handlers (tracker + tab-spinner).
    for (const h of pi.getHandlers("session_shutdown")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }
    const lastTitle = titles[titles.length - 1];
    expect(lastTitle).toBe("π - tmp");
  });

  it("keeps the session name in the title it restores on session_shutdown", async () => {
    const pi = createPiMock({ sessionName: "named" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: { setTitle: (title: string) => titles.push(title) },
      sessionManager: { getBranch: () => [], getSessionName: () => "named" },
    });
    const fire = async (event: string) => {
      for (const h of pi.getHandlers(event)) await (h as (...args: unknown[]) => unknown)({}, ctx);
    };

    await fire("session_start");
    await fire("agent_start");
    vi.advanceTimersByTime(80);
    // The shared session-name tracker resets on session_shutdown before this handler runs.
    await fire("session_shutdown");
    expect(titles.at(-1)).toBe("π - named - tmp");
  });

  it("unregisters event-bus listeners on session_shutdown", async () => {
    const pi = createPiMock({ sessionName: "after-reload" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: { setTitle: (title: string) => titles.push(title) },
    });

    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }

    // Fire all session_shutdown handlers so the tab-spinner unregisters its event-bus listeners
    for (const h of pi.getHandlers("session_shutdown")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }
    titles.length = 0;

    pi.events.emit("supi:working:start", { source: "supi-review" });
    vi.advanceTimersByTime(80);
    expect(titles).toHaveLength(0);
  });

  it("does not crash when getSessionName becomes stale before shutdown cleanup runs", async () => {
    const pi = createPiMock({ sessionName: "stale-test" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: { setTitle: (title: string) => titles.push(title) },
    });

    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }

    const agentStart = pi.handlers.get("agent_start")?.[0] as (
      event: unknown,
      context: unknown,
    ) => Promise<unknown>;

    await agentStart({}, ctx);
    vi.advanceTimersByTime(80);
    expect(titles.at(-1)).toBe("⠋ π - stale-test - tmp");

    (pi.getSessionName as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("stale extension");
    });

    expect(() => {
      vi.advanceTimersByTime(80);
    }).not.toThrow();
  });

  it("pauses spinner on supi:ask-user:start and resumes on supi:ask-user:end", async () => {
    const pi = createPiMock({ sessionName: "my-project" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const startHandlers = pi.getHandlers("agent_start");
    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: { setTitle: (t: string) => titles.push(t) },
    });

    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }
    await startHandlers[0]({}, ctx);
    titles.length = 0;
    vi.advanceTimersByTime(80);
    expect(titles).toHaveLength(1); // one tick before pause

    // Pause: no titles should appear after this
    pi.events.emit("supi:ask-user:start", { source: "supi-ask-user" });
    titles.length = 0;
    vi.advanceTimersByTime(200);
    expect(titles).toHaveLength(0);

    // Resume: spinner should start ticking again (continues from stored frame)
    pi.events.emit("supi:ask-user:end", { source: "supi-ask-user" });
    vi.advanceTimersByTime(80);
    expect(titles).toHaveLength(1);
    expect(titles[0]).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] π - my-project - tmp$/);
  });

  it("unbalanced supi:working:end does not stop spinner while agent is active", async () => {
    const pi = createPiMock({ sessionName: "my-project" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const startHandlers = pi.getHandlers("agent_start");
    const settledHandlers = pi.getHandlers("agent_settled");

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: { setTitle: (t: string) => titles.push(t) },
    });

    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }
    await startHandlers[0]({}, ctx);
    titles.length = 0;
    vi.advanceTimersByTime(80);
    expect(titles[0]).toMatch(/^⠋ π - my-project - tmp$/);

    // An unbalanced end (no matching start) should not drop below the agent's floor
    pi.events.emit("supi:working:end", { source: "supi-review" });
    titles.length = 0;
    vi.advanceTimersByTime(80);
    expect(titles[0]).toMatch(/^⠙ π - my-project - tmp$/);

    // agent_settled still shows ✓ when agent finishes
    await settledHandlers[0]({}, ctx);
    vi.advanceTimersByTime(200);
    expect(titles[titles.length - 1]).toBe("✓ π - my-project - tmp");
  });

  it("keeps the spinner active when agent work resumes during the settle window", async () => {
    const pi = createPiMock({ sessionName: "my-project" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const startHandlers = pi.getHandlers("agent_start");
    const settledHandlers = pi.getHandlers("agent_settled");
    const turnStartHandlers = pi.getHandlers("turn_start");

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: { setTitle: (t: string) => titles.push(t) },
    });

    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }

    await startHandlers[0]({}, ctx);
    vi.advanceTimersByTime(80);
    titles.length = 0;

    await settledHandlers[0]({}, ctx);
    vi.advanceTimersByTime(100);
    expect(titles).toHaveLength(1);
    expect(titles[0]).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] π - my-project - tmp$/);

    await turnStartHandlers[0]({}, ctx);
    vi.advanceTimersByTime(120);
    expect(titles.length).toBeGreaterThanOrEqual(2);
    expect(titles.at(-1)).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] π - my-project - tmp$/);
    expect(titles).not.toContain("✓ π - my-project - tmp");
  });

  it("waits for agent_settled before showing completion", async () => {
    const pi = createPiMock({ sessionName: "my-project" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const startHandlers = pi.getHandlers("agent_start");
    const settledHandlers = pi.getHandlers("agent_settled");

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: { setTitle: (t: string) => titles.push(t) },
    });

    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }

    await startHandlers[0]({}, ctx);
    await startHandlers[0]({}, ctx);
    vi.advanceTimersByTime(240);
    expect(titles).not.toContain("✓ π - my-project - tmp");

    await settledHandlers[0]({}, ctx);
    vi.advanceTimersByTime(200);
    expect(titles.at(-1)).toBe("✓ π - my-project - tmp");
  });

  it("updates the spinner title when session_info_changed fires after session_start", async () => {
    const pi = createPiMock({ sessionName: "before" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      ui: { setTitle: (t: string) => titles.push(t) },
    });

    // Initialise via session_start + agent_start
    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }
    const agStart = pi.handlers.get("agent_start")?.[0] as (
      e: unknown,
      c: unknown,
    ) => Promise<unknown>;
    await agStart?.({}, ctx);
    vi.advanceTimersByTime(80);
    expect(titles.at(-1)).toContain("before");

    // Rename via session_info_changed — spinner should use the new name
    const changedHandler = pi.handlers.get("session_info_changed")?.[0] as (
      event: { name?: string },
      ctx: unknown,
    ) => Promise<unknown>;
    await changedHandler?.({ name: "after" }, ctx);

    titles.length = 0;
    vi.advanceTimersByTime(80);
    expect(titles[0]).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] π - after - tmp$/);
  });

  it("sends a static working title outside the TUI only when the title text changes, without a bell", async () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    onTestFinished(() => write.mockRestore());
    const pi = createPiMock({ sessionName: "before" });
    tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);

    const titles: string[] = [];
    const ctx = makeCtx({
      cwd: "/tmp",
      mode: "rpc",
      ui: { setTitle: (t: string) => titles.push(t) },
    });
    const fire = async (event: string, payload: unknown = {}) => {
      for (const h of pi.getHandlers(event))
        await (h as (...args: unknown[]) => unknown)(payload, ctx);
    };

    await fire("session_start");
    await fire("agent_start");
    expect(titles).toEqual(["⠋ π - before - tmp"]);

    // Spinner frames pass, and nested work starts and ends: the title text stays the same.
    vi.advanceTimersByTime(800);
    pi.events.emit("supi:working:start", { source: "supi-test" });
    pi.events.emit("supi:working:end", { source: "supi-test" });
    expect(titles).toEqual(["⠋ π - before - tmp"]);

    // A rename changes the text, so the title is re-sent once.
    await fire("session_info_changed", { name: "after" });
    vi.advanceTimersByTime(800);
    expect(titles).toEqual(["⠋ π - before - tmp", "⠋ π - after - tmp"]);

    await fire("agent_settled");
    vi.advanceTimersByTime(200);
    expect(titles).toEqual(["⠋ π - before - tmp", "⠋ π - after - tmp", "✓ π - after - tmp"]);
    expect(write).not.toHaveBeenCalledWith("\x07");
  });

  it("keeps the plain title without spinner, icons, or bell while Herdr owns status signals", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      const pi = createPiMock({ sessionName: "fix-login" });
      tabSpinner(pi as unknown as Parameters<typeof tabSpinner>[0]);
      const titles: string[] = [];
      const ctx = makeCtx({ cwd: "/tmp", ui: { setTitle: (t: string) => titles.push(t) } });
      const fire = async (event: string) => {
        for (const h of pi.getHandlers(event))
          await (h as (...args: unknown[]) => unknown)({}, ctx);
      };

      await fire("session_start");
      await fire("agent_start");
      vi.advanceTimersByTime(800);
      pi.events.emit("supi:review:review-done", { kind: "success" });
      await fire("agent_settled");
      vi.advanceTimersByTime(200);

      expect(titles.length).toBeGreaterThan(0);
      expect(new Set(titles)).toEqual(new Set(["π - fix-login - tmp"]));
      expect(write).not.toHaveBeenCalledWith("\x07");
    } finally {
      write.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
