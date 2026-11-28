import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createPiMock, getTool, getTools, makeCtx } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it, vi } from "vitest";
// We import the extension factory but we also export executeAskUser for direct testing
import askUserExtension from "../../src/ask-user.ts";
import type { AskUserInteractionResult } from "../../src/types.ts";

type PiApi = ReturnType<typeof createPiMock> & ExtensionAPI;

type BaseUi = Omit<ReturnType<typeof makeCtx>["ui"], "custom">;

type UnsupportedCtx = Omit<ReturnType<typeof makeCtx>, "ui"> & {
  abort: ReturnType<typeof vi.fn>;
  ui: BaseUi & {
    custom?: undefined;
    setWorkingVisible: ReturnType<typeof vi.fn>;
  };
};

type FormCtx = Omit<ReturnType<typeof makeCtx>, "ui"> & {
  abort: ReturnType<typeof vi.fn>;
  ui: BaseUi & {
    custom: (
      factory: (
        tui: unknown,
        theme: unknown,
        kb: unknown,
        done: (value: unknown) => void,
      ) => unknown,
    ) => Promise<unknown>;
    setWorkingVisible: ReturnType<typeof vi.fn>;
    getEditorComponent?: ReturnType<typeof vi.fn>;
  };
};

const request = {
  title: "Formatter decision",
  questions: [
    {
      type: "choice" as const,
      id: "formatter",
      header: "Formatter",
      prompt: "Which formatter should I use?",
      options: [
        { value: "biome", label: "Biome" },
        { value: "prettier", label: "Prettier" },
      ],
      recommendation: "biome",
    },
  ],
};

function makeUnsupportedCtx(): UnsupportedCtx {
  const ctx = makeCtx({ hasUI: true, mode: "tui", abort: vi.fn() }) as unknown as UnsupportedCtx;
  ctx.ui.custom = undefined;
  ctx.ui.setWorkingVisible = vi.fn();
  return ctx;
}

function makeFormCtx(result: unknown): FormCtx {
  const ctx = makeCtx({ hasUI: true, mode: "tui", abort: vi.fn() }) as unknown as FormCtx;
  ctx.ui.setWorkingVisible = vi.fn();
  ctx.ui.custom = (async (factory: Parameters<FormCtx["ui"]["custom"]>[0]) => {
    factory(
      { terminal: { rows: 40 }, requestRender() {} },
      { fg: (_color: string, text: string) => text },
      { matches: () => false },
      () => undefined,
    );
    return result;
  }) as unknown as FormCtx["ui"]["custom"];
  return ctx;
}

describe("ask_user tool", () => {
  /** Fire session_start like a real pi session so prompting-surface config
   *  resolution and mode-gated registration run. */
  async function fireSessionStart(
    pi: PiApi,
    mode: "tui" | "rpc" | "json" | "print",
  ): Promise<void> {
    const ctx = makeCtx({ hasUI: true, mode }) as unknown as ReturnType<typeof makeCtx>;
    // The mock session manager lacks getSessionId, which prompt-surface diagnostics read.
    Object.assign(ctx.sessionManager, { getSessionId: vi.fn(() => "sid-1") });
    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }
  }

  /** Register the extension and start a TUI session, as pi does at startup. */
  async function setupTuiExtension(options: { sessionName?: string } = {}): Promise<PiApi> {
    const pi = createPiMock(options) as unknown as PiApi;
    askUserExtension(pi);
    await fireSessionStart(pi, "tui");
    return pi;
  }

  it("registers the ask_user tool with blocking guidance metadata after a TUI session starts", async () => {
    const pi = await setupTuiExtension();
    const tool = getTool(pi, "ask_user");

    expect(tool.label).toBe("Ask User");
    expect(tool).toMatchObject({ exposure: "model-only" });
    expect((tool as { executionMode?: string }).executionMode).toBe("sequential");
    expect(tool.description).toContain("focused user decision blocks progress");
    expect(tool.description).toContain("Not for status updates or broad surveys");
    expect(tool.description).not.toMatch(/2,000 lines|50 KB/i);
    expect(tool.promptSnippet).toBe("request a focused blocking user decision");
    expect(tool.promptGuidelines?.every((guideline) => guideline.includes("ask_user"))).toBe(true);
  });

  it("registers a session_start handler for configurable prompt-surface resolution", () => {
    const pi = createPiMock() as unknown as PiApi;
    askUserExtension(pi);
    const handler = pi.getHandlers("session_start");
    // Two handlers: createSessionNameTracker (from supi-core/session) + ask-user's own
    expect(handler).toHaveLength(2);
  });

  it("does not register the tool at factory time", () => {
    const pi = createPiMock() as unknown as PiApi;
    askUserExtension(pi);
    expect(getTools(pi).some((tool) => tool.name === "ask_user")).toBe(false);
  });

  it.each(["rpc", "json", "print"] as const)(
    "does not register the tool in %s mode",
    async (mode) => {
      const pi = createPiMock() as unknown as PiApi;
      askUserExtension(pi);
      await fireSessionStart(pi, mode);
      expect(getTools(pi).some((tool) => tool.name === "ask_user")).toBe(false);
    },
  );

  it("throws for invalid forms", async () => {
    const pi = await setupTuiExtension();
    const tool = getTool(pi, "ask_user");

    await expect(
      tool.execute("tc-1", { questions: [] }, undefined, undefined, makeUnsupportedCtx()),
    ).rejects.toThrow("supports 1-10 questions only");
  });

  it("throws when custom form support is unavailable", async () => {
    const pi = await setupTuiExtension({ sessionName: "My Session" });
    const tool = getTool(pi, "ask_user");
    const ctx = makeUnsupportedCtx();

    await expect(tool.execute("tc-2", request, undefined, undefined, ctx)).rejects.toThrow(
      "requires a TUI with custom form support",
    );
  });

  it("throws in RPC mode even though ctx.hasUI is true", async () => {
    const pi = await setupTuiExtension({ sessionName: "My Session" });
    const tool = getTool(pi, "ask_user");
    const ctx = makeFormCtx(undefined);
    const rpcCtx = { ...ctx, hasUI: true, mode: "rpc" };

    await expect(tool.execute("tc-2b", request, undefined, undefined, rpcCtx)).rejects.toThrow(
      "requires an interactive TUI session",
    );
  });

  it("records successful form submissions with outcome and responses", async () => {
    const pi = await setupTuiExtension({ sessionName: "My Session" });
    const tool = getTool(pi, "ask_user");
    const ctx = makeFormCtx({
      outcome: "submitted",
      comment: "Form-level note",
      responses: [
        {
          questionId: "formatter",
          questionComment: "Need to be careful",
          answer: {
            kind: "choice",
            answered: true,
            options: [
              { value: "biome", label: "Biome", selected: true, comment: "Use repo defaults" },
              { value: "prettier", label: "Prettier", selected: false, comment: "Avoid here" },
            ],
          },
        },
      ],
    });

    const result = (await tool.execute("tc-3", request, undefined, undefined, ctx)) as {
      content: { type: string; text: string }[];
      details: {
        outcome: string;
        comment?: string;
        responses: Array<{ questionId: string }>;
      };
    };

    expect(result.details.outcome).toBe("submitted");
    expect(result.details.comment).toBe("Form-level note");
    expect(result.details.responses).toHaveLength(1);
    expect(result.details.responses[0].questionId).toBe("formatter");
    expect(result.content[0]?.text).toContain("Form-level note");
    expect(result.content[0]?.text).toContain("Need to be careful");
    expect(result.content[0]?.text).toContain("Biome");
    expect(result.content[0]?.text).toContain("Use repo defaults");
    expect(result.content[0]?.text).toContain("Prettier");
    expect(result.content[0]?.text).toContain("Avoid here");
    expect(ctx.abort).not.toHaveBeenCalled();
  });

  it("forwards the configured editor lookup to the form renderer", async () => {
    const pi = await setupTuiExtension();
    const tool = getTool(pi, "ask_user");
    const ctx = makeFormCtx({
      outcome: "submitted",
      responses: [
        {
          questionId: "formatter",
          answer: {
            kind: "choice",
            answered: true,
            options: [{ value: "biome", label: "Biome", selected: true }],
          },
        },
      ],
    });
    ctx.ui.getEditorComponent = vi.fn(() => undefined);

    await tool.execute("tc-editor", request, undefined, undefined, ctx);

    expect(ctx.ui.getEditorComponent).toHaveBeenCalledTimes(1);
  });

  it("aborts the turn when the form returns an internal cancel result", async () => {
    const pi = await setupTuiExtension();
    const tool = getTool(pi, "ask_user");
    const ctx = makeFormCtx({ kind: "cancel" } as AskUserInteractionResult);

    await expect(tool.execute("tc-4", request, undefined, undefined, ctx)).rejects.toThrow(
      "interaction was cancelled",
    );

    expect(ctx.abort).toHaveBeenCalledTimes(1);
  });

  it("aborts the turn when the form returns an internal abort result", async () => {
    const pi = await setupTuiExtension();
    const tool = getTool(pi, "ask_user");
    const ctx = makeFormCtx({ kind: "abort" } as AskUserInteractionResult);

    await expect(tool.execute("tc-4b", request, undefined, undefined, ctx)).rejects.toThrow(
      "interaction was cancelled",
    );

    expect(ctx.abort).toHaveBeenCalledTimes(1);
  });

  it("rejects a second concurrent ask_user call", async () => {
    const pi = await setupTuiExtension();
    const tool = getTool(pi, "ask_user");

    let resolveFirst: ((value: unknown) => void) | undefined;
    const sharedTui = { terminal: { rows: 40 }, requestRender() {} };
    const makePendingCtx = () => {
      const ctx = makeCtx({ hasUI: true, mode: "tui", abort: vi.fn() }) as unknown as FormCtx;
      ctx.ui.setWorkingVisible = vi.fn();
      ctx.ui.setTitle = vi.fn();
      ctx.ui.custom = (async (factory: Parameters<FormCtx["ui"]["custom"]>[0]) =>
        await new Promise<unknown>((resolve, reject) => {
          try {
            factory(sharedTui, {}, {}, resolve);
            resolveFirst ??= resolve;
          } catch (error) {
            reject(error);
          }
        })) as unknown as FormCtx["ui"]["custom"];
      return ctx;
    };
    const firstCtx = makePendingCtx();
    const secondCtx = makePendingCtx();

    const pending = tool.execute("tc-5", request, undefined, undefined, firstCtx);
    await expect(tool.execute("tc-6", request, undefined, undefined, secondCtx)).rejects.toThrow(
      "already in flight",
    );

    expect(firstCtx.ui.setWorkingVisible).toHaveBeenCalledTimes(1);
    expect(firstCtx.ui.setWorkingVisible).toHaveBeenCalledWith(false);
    expect(firstCtx.ui.setTitle).toHaveBeenCalledTimes(1);
    expect(secondCtx.ui.setWorkingVisible).not.toHaveBeenCalled();
    expect(secondCtx.ui.setTitle).not.toHaveBeenCalled();
    // Only the first form announces itself; the rejected second call emits nothing.
    expect(pi.events.emit).toHaveBeenCalledTimes(2);
    expect(pi.events.emit).toHaveBeenCalledWith("supi:waiting-ui:start", {
      source: "supi-ask-user",
      label: "Waiting for your answer",
    });
    expect(pi.events.emit).toHaveBeenCalledWith("supi:ask-user:start", {
      source: "supi-ask-user",
    });

    resolveFirst?.({
      outcome: "submitted",
      comment: "Done",
      responses: [
        {
          questionId: "formatter",
          answer: {
            kind: "choice",
            answered: true,
            options: [{ value: "biome", label: "Biome", selected: true }],
          },
        },
      ],
    });
    await pending;

    expect(firstCtx.ui.setWorkingVisible).toHaveBeenNthCalledWith(2, true);
    expect(firstCtx.ui.setTitle).toHaveBeenCalledTimes(2);
    expect(secondCtx.ui.setWorkingVisible).not.toHaveBeenCalled();
    expect(secondCtx.ui.setTitle).not.toHaveBeenCalled();
    expect(vi.mocked(pi.events.emit).mock.calls.map(([name]) => name)).toEqual([
      "supi:waiting-ui:start",
      "supi:ask-user:start",
      "supi:ask-user:end",
      "supi:waiting-ui:end",
    ]);
  });

  it("emits start and end events around successful form interaction", async () => {
    const pi = await setupTuiExtension();
    const tool = getTool(pi, "ask_user");

    await tool.execute(
      "tc-7",
      request,
      undefined,
      undefined,
      makeFormCtx({
        outcome: "submitted",
        responses: [
          {
            questionId: "formatter",
            answer: {
              kind: "choice",
              answered: true,
              options: [{ value: "biome", label: "Biome", selected: true }],
            },
          },
        ],
      }),
    );

    expect(pi.events.emit).toHaveBeenCalledWith("supi:ask-user:start", {
      source: "supi-ask-user",
    });
    expect(pi.events.emit).toHaveBeenCalledWith("supi:ask-user:end", {
      source: "supi-ask-user",
    });
  });

  it("handles needs_discussion outcome without aborting", async () => {
    const pi = await setupTuiExtension({ sessionName: "My Session" });
    const tool = getTool(pi, "ask_user");
    const ctx = makeFormCtx({
      outcome: "needs_discussion",
      comment: "Need more context",
      responses: [
        {
          questionId: "formatter",
          questionComment: "Need formatter trade-offs",
          answer: {
            kind: "choice",
            answered: false,
            options: [
              {
                value: "prettier",
                label: "Prettier",
                selected: false,
                comment: "May fit the team better",
              },
            ],
          },
        },
      ],
    });

    const result = (await tool.execute("tc-8", request, undefined, undefined, ctx)) as {
      content: { type: string; text: string }[];
      details: { outcome: string };
    };

    expect(result.details.outcome).toBe("needs_discussion");
    expect(ctx.abort).not.toHaveBeenCalled();
    expect(result.content[0]?.text).toMatch(/unanswered|Unanswered/);
    expect(result.content[0]?.text).toContain("Need more context");
    expect(result.content[0]?.text).toContain("Need formatter trade-offs");
    expect(result.content[0]?.text).toContain("May fit the team better");
  });

  it("restores the terminal title with the session name from session_info_changed", async () => {
    const pi = createPiMock({ sessionName: "before-rename" }) as unknown as PiApi;
    askUserExtension(pi);

    const setTitleCalls: string[] = [];
    const ctx = makeFormCtx({
      outcome: "submitted",
      responses: [
        {
          questionId: "formatter",
          answer: {
            kind: "choice",
            answered: true,
            options: [{ value: "biome", label: "Biome", selected: true }],
          },
        },
      ],
    });
    (ctx as Record<string, unknown>).sessionManager = {
      getBranch: vi.fn(() => []),
      getSessionId: vi.fn(() => "sid-1"),
    };
    (ctx.ui as { setTitle: (title: string) => void }).setTitle = (title: string) =>
      setTitleCalls.push(title);

    // Fire session_start so the tracker + re-registration runs
    for (const h of pi.getHandlers("session_start")) {
      await (h as (...args: unknown[]) => unknown)({}, ctx);
    }

    // Rename via session_info_changed
    const changedHandler = pi.handlers.get("session_info_changed")?.[0] as (
      event: { name?: string },
      ctx: unknown,
    ) => Promise<unknown>;
    await changedHandler?.({ name: "after-rename" }, ctx);

    // Execute the re-registered tool (after session_start)
    const tool = getTool(pi, "ask_user");
    await tool.execute("tc-rename", request, undefined, undefined, ctx);

    // The finally block should call restoreTerminalTitle with the renamed session
    expect(setTitleCalls.length).toBeGreaterThanOrEqual(1);
    expect(setTitleCalls.at(-1)).toContain("after-rename");
    expect(setTitleCalls.at(-1)).not.toContain("before-rename");
  });

  it("keeps the plain title and rings no bell while Herdr owns status signals", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      const pi = await setupTuiExtension({ sessionName: "fix-login" });
      const setTitleCalls: string[] = [];
      const ctx = makeFormCtx({
        outcome: "submitted",
        responses: [
          {
            questionId: "formatter",
            answer: {
              kind: "choice",
              answered: true,
              options: [{ value: "biome", label: "Biome", selected: true }],
            },
          },
        ],
      });
      (ctx.ui as { setTitle: (title: string) => void }).setTitle = (title: string) =>
        setTitleCalls.push(title);

      await getTool(pi, "ask_user").execute("tc-herdr", request, undefined, undefined, ctx);

      expect(setTitleCalls).toEqual(["π - fix-login - project"]);
      expect(write).not.toHaveBeenCalledWith("\x07");
    } finally {
      write.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
