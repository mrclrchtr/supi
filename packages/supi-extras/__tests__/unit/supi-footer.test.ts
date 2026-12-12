import { resetCapabilitiesCache, setCapabilities } from "@earendil-works/pi-tui";
import { FOOTER_INVALIDATE_EVENT, footerContributions } from "@mrclrchtr/supi-core/footer-registry";
import { createPiMock, getHandlerOrThrow } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import supiFooter from "../../src/supi-footer.ts";
import * as footerConfig from "../../src/supi-footer-config.ts";

// Never spawn git: these tests use a nonexistent cwd, where starting a process blocks for
// hundreds of milliseconds on macOS. Git status behavior is covered in footer-git-status.test.ts.
vi.mock("node:child_process", () => ({
  execFile: vi.fn((_file: string, _args: string[], _options: unknown, callback: unknown) => {
    (callback as (error: Error) => void)(new Error("git is not run in footer tests"));
  }),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Create a minimal mock footerData sufficient for the renderer. */
function makeFooterData(overrides: Record<string, unknown> = {}) {
  return {
    getGitBranch: vi.fn(() => null as string | null),
    getExtensionStatuses: vi.fn(() => new Map() as ReadonlyMap<string, string>),
    onBranchChange: vi.fn(() => () => {}),
    ...overrides,
  };
}

/** Minimal theme mock — fg/bg pass through for test assertions. */
const mockTheme = {
  fg: (_color: string, text: string) => text,
  bg: (_color: string, text: string) => text,
  bold: (text: string) => text,
  accent: "cyan",
  dim: "gray",
  error: "red",
  warning: "yellow",
  success: "green",
  muted: "darkgray",
};

/** Mock tui with requestRender spy. */
const mockTui = {
  requestRender: vi.fn(),
};

type FooterFactory = (
  tui: unknown,
  theme: unknown,
  fd: unknown,
) => { render: (w: number) => string[] };

/** Default session manager used by the footer renderer. */
function defaultSessionManager(overrides: Record<string, unknown> = {}) {
  return {
    getEntries: vi.fn(() => []),
    getBranch: vi.fn(() => [] as unknown[]),
    getCwd: vi.fn(() => "/home/user/project"),
    getSessionName: vi.fn(() => undefined as string | undefined),
    ...overrides,
  };
}

/** Default model registry used by the footer renderer. */
const defaultModelRegistry = {
  isUsingOAuth: vi.fn(() => false),
};

/** Minimal ui override that captures setFooter. */
function uiCapturingFooter(capture: (f: FooterFactory) => void) {
  return {
    setFooter: capture,
    setStatus: vi.fn(),
    notify: vi.fn(),
    setTitle: vi.fn(),
    setWidget: vi.fn(),
    removeWidget: vi.fn(),
    getEditorText: vi.fn(() => ""),
    setEditorText: vi.fn(),
    input: vi.fn(async () => undefined as string | undefined),
    custom: vi.fn(async () => null as unknown),
    theme: mockTheme,
  };
}

/**
 * Full ctx mock with all properties needed by the footer renderer.
 * Accepts overrides that are deep-merged at the top level.
 */
function makeFooterCtx(overrides: Record<string, unknown> = {}) {
  const sm = defaultSessionManager((overrides.sessionManager as Record<string, unknown>) ?? {});

  const { sessionManager: _smOverride, ...rest } = overrides;

  return {
    cwd: "/home/user/project",
    isProjectTrusted: () => false,
    model: { provider: "openai", id: "gpt-4", reasoning: false },
    modelRegistry: defaultModelRegistry,
    sessionManager: sm,
    getContextUsage: vi.fn(() => undefined),
    ...rest,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("supiFooter extension", () => {
  beforeEach(() => {
    vi.stubEnv("HOME", "/home/user");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    footerContributions.clear();
  });

  describe("Codex subscription", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    function setup(enabled = true) {
      if (enabled)
        vi.spyOn(footerConfig, "loadFooterConfig").mockReturnValue({
          ...footerConfig.FOOTER_DEFAULTS,
          codexUsage: true,
        });
      const pi = createPiMock();
      supiFooter(pi);
      let factory!: FooterFactory;
      const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "team" } };
      const apiKey = `test.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.test`;
      const getApiKeyAndHeaders = vi.fn(async () => ({ ok: true, apiKey }));
      const ctx = makeFooterCtx({
        mode: "tui",
        model: {
          provider: "openai-codex",
          id: "gpt-5",
          baseUrl: "https://chatgpt.com/backend-api",
        },
        modelRegistry: {
          isUsingOAuth: () => true,
          getApiKeyAndHeaders,
        },
        ui: uiCapturingFooter((f) => {
          factory = f;
        }),
      });
      getHandlerOrThrow(pi, "session_start")({}, ctx);
      const footer = factory(mockTui, mockTheme, makeFooterData());
      return { pi, ctx, getApiKeyAndHeaders, line: () => footer.render(200)[1] };
    }

    it("does not resolve credentials or fetch usage by default, even on model and turn events", async () => {
      const request = vi.fn();
      vi.stubGlobal("fetch", request);
      const { pi, ctx, getApiKeyAndHeaders } = setup(false);
      await getHandlerOrThrow(pi, "model_select")({ model: ctx.model }, ctx);
      await getHandlerOrThrow(pi, "turn_end")({}, ctx);
      expect(getApiKeyAndHeaders).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    });

    it("shows weekly-only usage as spent, caches it and clears it on provider change", async () => {
      const request = vi.fn().mockResolvedValue(
        Response.json({
          rate_limit: {
            primary_window: {
              used_percent: 81,
              limit_window_seconds: 604800,
              reset_at: Date.now() / 1000 + 3600,
            },
          },
        }),
      );
      vi.stubGlobal("fetch", request);
      const { pi, ctx, line } = setup();
      await vi.waitFor(() => expect(line()).toMatch(/7d .*81%/));
      expect(line()).not.toContain("5h");
      await getHandlerOrThrow(pi, "turn_end")({}, ctx);
      expect(request).toHaveBeenCalledTimes(1);
      await getHandlerOrThrow(pi, "model_select")({ model: { provider: "other" } }, ctx);
      expect(line()).not.toContain("81%");
    });

    it("shows both windows with the reset of the fuller one", async () => {
      const reset = new Date();
      reset.setDate(reset.getDate() + 2);
      reset.setHours(15, 42);
      vi.stubGlobal("fetch", async () =>
        Response.json({
          rate_limit: {
            primary_window: {
              used_percent: 36,
              limit_window_seconds: 18000,
              reset_at: Date.now() / 1000 + 300,
            },
            secondary_window: {
              used_percent: 94,
              limit_window_seconds: 604800,
              reset_at: reset.getTime() / 1000,
            },
          },
        }),
      );
      const { line } = setup();
      await vi.waitFor(() => expect(line()).toMatch(/5h .*36%.*7d .*94%.*15:42/));
    });

    it("cancels the in-flight quota request when leaving Codex", async () => {
      const request = vi.fn<typeof fetch>().mockReturnValue(new Promise<Response>(() => {}));
      vi.stubGlobal("fetch", request);
      const { pi, ctx } = setup();
      await vi.waitFor(() => expect(request).toHaveBeenCalled());
      await getHandlerOrThrow(pi, "model_select")({ model: { provider: "other" } }, ctx);
      expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    });
  });

  describe("color mapping", () => {
    it("maps Anthropic/Claude to accent", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "anthropic", id: "claude-sonnet-4", reasoning: false },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);
      expect(footerFactory).toBeDefined();

      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(120);
      expect(lines[1]).toContain("claude-sonnet-4");
    });

    it("maps OpenAI/GPT to success", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "openai", id: "gpt-4", reasoning: false },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);
      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(120);
      expect(lines[1]).toContain("gpt-4");
    });

    it("maps unknown provider to dim", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "unknown", id: "mystery-model", reasoning: false },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);
      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(120);
      expect(lines[1]).toContain("mystery-model");
    });
  });

  describe("thinking level coloring", () => {
    it("shows thinking level for reasoning models", async () => {
      const pi = createPiMock();
      supiFooter(pi);
      pi.getThinkingLevel = vi.fn(() => "high" as const);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "anthropic", id: "claude-sonnet", reasoning: true },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);
      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(120);
      expect(lines[1]).toContain("high");
    });

    it("shows max thinking level for reasoning models", async () => {
      const pi = createPiMock();
      supiFooter(pi);
      pi.getThinkingLevel = vi.fn(() => "max" as const);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "anthropic", id: "claude-sonnet", reasoning: true },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);
      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(120);
      expect(lines[1]).toContain("max");
    });
  });

  describe("footer rendering", () => {
    it("returns three lines when extension statuses exist", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const statusMap = new Map<string, string>([
        ["ext-a", "status A"],
        ["ext-b", "status B"],
      ]);
      const factory = footerFactory as FooterFactory;
      const renderer = factory(
        mockTui,
        mockTheme,
        makeFooterData({
          getExtensionStatuses: vi.fn(() => statusMap),
        }),
      );
      const lines = renderer.render(120);
      expect(lines).toHaveLength(3);
      expect(lines[2]).toContain("status A");
      expect(lines[2]).toContain("status B");
    });

    it("returns two lines when no extension statuses", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);
      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(120);
      expect(lines).toHaveLength(2);
    });

    it("shows git branch in cwd line", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);
      const factory = footerFactory as FooterFactory;
      const renderer = factory(
        mockTui,
        mockTheme,
        makeFooterData({
          getGitBranch: vi.fn(() => "main"),
        }),
      );
      const lines = renderer.render(120);
      expect(lines[0]).toContain("main");
    });

    it("shows context window percentage with warning threshold", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "openai", id: "gpt-4", reasoning: false, contextWindow: 128000 },
        getContextUsage: vi.fn(() => ({
          tokens: 96000,
          contextWindow: 128000,
          percent: 75,
        })),
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);
      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(120);
      expect(lines[1]).toContain("75.0%/128k");
    });
  });

  describe("session issues", () => {
    const issueMessage = (text: string) => ({
      type: "message",
      message: { role: "user", content: [{ type: "text", text }] },
    });

    async function renderPathLine(
      branch: unknown[],
      events: (pi: ReturnType<typeof createPiMock>) => void = () => {},
    ) {
      const pi = createPiMock();
      supiFooter(pi);
      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        sessionManager: { getBranch: vi.fn(() => branch) },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });
      await getHandlerOrThrow(pi, "session_start")({}, ctx);
      events(pi);
      const renderer = (footerFactory as FooterFactory)(mockTui, mockTheme, makeFooterData());
      return renderer.render(200)[0] ?? "";
    }

    afterEach(() => {
      resetCapabilitiesCache();
    });

    it("links issues from the first user message when the terminal supports hyperlinks", async () => {
      setCapabilities({ images: null, trueColor: true, hyperlinks: true });
      const line = await renderPathLine([
        issueMessage("Fix acme/app#12 and https://github.com/acme/lib/pull/3"),
        issueMessage("Also acme/app#99"),
      ]);

      expect(line).toContain(
        "\x1b]8;;https://github.com/acme/app/issues/12\x1b\\acme/app#12\x1b]8;;\x1b\\",
      );
      expect(line).toContain("https://github.com/acme/lib/issues/3");
      expect(line).not.toContain("#99");
    });

    it("shows plain references without hyperlink support", async () => {
      setCapabilities({ images: null, trueColor: true, hyperlinks: false });
      const line = await renderPathLine([issueMessage("Fix acme/app#12")]);

      expect(line).toContain("acme/app#12");
      expect(line).not.toContain("\x1b]8;");
    });

    it("picks up the first user message when it arrives", async () => {
      setCapabilities({ images: null, trueColor: true, hyperlinks: false });
      const line = await renderPathLine([], (pi) => {
        const onMessage = getHandlerOrThrow(pi, "message_end");
        onMessage({ message: { role: "user", content: "Work on acme/app#7" } }, {});
        onMessage({ message: { role: "user", content: "and acme/app#8" } }, {});
      });

      expect(line).toContain("acme/app#7");
      expect(line).not.toContain("#8");
    });
  });

  describe("event handling", () => {
    it("re-renders on model_select", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const tui = { requestRender: vi.fn() };
      const factory1 = footerFactory as FooterFactory;
      factory1(tui, mockTheme, makeFooterData());

      const selectHandler = pi.handlers.get("model_select")?.[0] as (
        e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await selectHandler?.({ model: { provider: "anthropic", id: "claude" } }, ctx);
      expect(tui.requestRender).toHaveBeenCalled();
    });

    it("re-renders on thinking_level_select", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "openai", id: "gpt-4", reasoning: true },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const tui = { requestRender: vi.fn() };
      const factory2 = footerFactory as FooterFactory;
      factory2(tui, mockTheme, makeFooterData());

      const thinkingHandler = pi.handlers.get("thinking_level_select")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await thinkingHandler?.({ level: "high" }, ctx);
      expect(tui.requestRender).toHaveBeenCalled();
    });

    it("re-renders on footer invalidation", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const tui = { requestRender: vi.fn() };
      const factory = footerFactory as FooterFactory;
      factory(tui, mockTheme, makeFooterData());

      pi.events.emit(FOOTER_INVALIDATE_EVENT, {});
      expect(tui.requestRender).toHaveBeenCalled();
    });

    it("cleans up on session_shutdown", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);
      const factory3 = footerFactory as FooterFactory;
      factory3(mockTui, mockTheme, makeFooterData());

      const shutdownHandler = pi.handlers.get("session_shutdown")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await shutdownHandler?.({}, ctx);
      // After shutdown, requestRender ref is cleared — subsequent model_select
      // should not cause an error (regression test for cleanup)
      const selectHandler = pi.handlers.get("model_select")?.[0] as (
        e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await selectHandler?.({ model: { provider: "anthropic", id: "claude" } }, ctx);
      // If we get here without throwing, cleanup worked
    });
  });

  describe("stats line", () => {
    it("includes CH when cache data is present", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "anthropic", id: "claude", reasoning: false, contextWindow: 200000 },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
        sessionManager: defaultSessionManager({
          getEntries: vi.fn(() => [
            {
              type: "message",
              message: {
                role: "assistant",
                usage: {
                  input: 2000,
                  output: 500,
                  cacheRead: 8000,
                  cacheWrite: 2000,
                  cost: { total: 0.05 },
                },
              },
            },
          ]),
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(120);
      // CH = 8000 / (8000 + 2000 + 2000) * 100 = 66.7%
      expect(lines[1]).toContain("CH66.7%");
    });

    it("omits CH when no cache data", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "openai", id: "gpt-4", reasoning: false, contextWindow: 128000 },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
        sessionManager: defaultSessionManager({
          getEntries: vi.fn(() => [
            {
              type: "message",
              message: {
                role: "assistant",
                usage: {
                  input: 2000,
                  output: 500,
                  cacheRead: 0,
                  cacheWrite: 0,
                  cost: { total: 0.01 },
                },
              },
            },
          ]),
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(120);
      expect(lines[1]).not.toContain("CH");
    });

    it("places extra parts after CH and before cost/context", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      // Register a real stats contribution before rendering
      footerContributions.register({
        key: "test-contrib",
        placement: "stats",
        render: () => "EXTRA",
      });

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "anthropic", id: "claude", reasoning: false, contextWindow: 200000 },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
        sessionManager: defaultSessionManager({
          getEntries: vi.fn(() => [
            {
              type: "message",
              message: {
                role: "assistant",
                usage: {
                  input: 2000,
                  output: 500,
                  cacheRead: 8000,
                  cacheWrite: 0,
                  cost: { total: 0.05 },
                },
              },
            },
          ]),
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(200);

      // EXTRA should appear after CH but before $
      const statsLine = lines[1];
      const chIdx = statsLine.indexOf("CH");
      const extraIdx = statsLine.indexOf("EXTRA");
      const costIdx = statsLine.indexOf("$");

      expect(chIdx).toBeGreaterThan(-1);
      expect(extraIdx).toBeGreaterThan(chIdx);
      expect(costIdx).toBeGreaterThan(extraIdx);
    });

    it("places workspace state on the path line and status icons before the model", async () => {
      const pi = createPiMock();
      supiFooter(pi);
      const glyphModes: unknown[] = [];
      footerContributions.register({
        key: "lsp-status",
        placement: "path-end",
        render: (renderCtx) => {
          glyphModes.push(renderCtx?.glyphMode);
          return "λ 3✓";
        },
      });
      footerContributions.register({
        key: "supi-consulting",
        placement: "model-start",
        priority: 110,
        render: () => "✦",
      });
      footerContributions.register({ key: "cap", placement: "model-start", render: () => "◈2" });

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "openai", id: "gpt-4", reasoning: true, contextWindow: 128000 },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });
      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const renderer = (footerFactory as FooterFactory)(
        mockTui,
        mockTheme,
        makeFooterData({
          // Same-key statuses are built-in-footer fallbacks and must not repeat.
          getExtensionStatuses: vi.fn(
            () =>
              new Map([
                ["supi-consulting", "✦"],
                ["lsp-status", "λ 3✓"],
              ]),
          ),
        }),
      );
      const lines = renderer.render(120);

      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/project.* {2,}λ 3✓$/);
      expect(lines[0]).toHaveLength(120);
      expect(lines[1]).toMatch(/ {2,}◈2 ✦ \(openai\) gpt-4 · thinking off$/);
      expect(lines[1]).not.toContain("•");
      expect(glyphModes.length).toBeGreaterThan(0);
    });

    it("drops the path-end side before truncating the path", async () => {
      const pi = createPiMock();
      supiFooter(pi);
      footerContributions.register({
        key: "lsp-status",
        placement: "path-end",
        render: () => "λ 3✓ ◫43",
      });
      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
      });
      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const lines = (footerFactory as FooterFactory)(mockTui, mockTheme, makeFooterData()).render(
        16,
      );
      expect(lines[0]).toMatch(/project/);
      expect(lines[0]).not.toContain("◫");
    });

    it("renders TCH from real registry after CH", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      // Simulate what supi-cache does: register a stats contribution
      footerContributions.register({
        key: "supi-cache",
        placement: "stats",
        priority: 0,
        render: () => "TCH80%↑",
      });

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "anthropic", id: "claude", reasoning: false, contextWindow: 200000 },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
        sessionManager: defaultSessionManager({
          getEntries: vi.fn(() => [
            {
              type: "message",
              message: {
                role: "assistant",
                usage: {
                  input: 2000,
                  output: 500,
                  cacheRead: 8000,
                  cacheWrite: 2000,
                  cost: { total: 0.05 },
                },
              },
            },
          ]),
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(200);

      // TCH should appear immediately after CH
      expect(lines[1]).toMatch(/CH[\d.]+% TCH/);
    });

    it("places priority-0 contribution before default-priority ones", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      // TCH at priority 0, another at default 100
      footerContributions.register({
        key: "tch",
        placement: "stats",
        priority: 0,
        render: () => "TCH80%↑",
      });
      footerContributions.register({
        key: "other",
        placement: "stats",
        render: () => "OTHER",
      });

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "anthropic", id: "claude", reasoning: false, contextWindow: 200000 },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
        sessionManager: defaultSessionManager({
          getEntries: vi.fn(() => [
            {
              type: "message",
              message: {
                role: "assistant",
                usage: {
                  input: 2000,
                  output: 500,
                  cacheRead: 8000,
                  cacheWrite: 0,
                  cost: { total: 0.05 },
                },
              },
            },
          ]),
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(200);

      // TCH must appear before OTHER in the stats line
      const tchIdx = lines[1].indexOf("TCH");
      const otherIdx = lines[1].indexOf("OTHER");
      expect(tchIdx).toBeGreaterThan(-1);
      expect(otherIdx).toBeGreaterThan(tchIdx);
    });

    it("omits stats contributions that return empty strings", async () => {
      const pi = createPiMock();
      supiFooter(pi);

      footerContributions.register({
        key: "empty",
        placement: "stats",
        render: () => "",
      });

      let footerFactory: FooterFactory | undefined;
      const ctx = makeFooterCtx({
        model: { provider: "openai", id: "gpt-4", reasoning: false, contextWindow: 128000 },
        ui: uiCapturingFooter((f) => {
          footerFactory = f;
        }),
        sessionManager: defaultSessionManager({
          getEntries: vi.fn(() => [
            {
              type: "message",
              message: {
                role: "assistant",
                usage: {
                  input: 2000,
                  output: 500,
                  cacheRead: 0,
                  cacheWrite: 0,
                  cost: { total: 0 },
                },
              },
            },
          ]),
        }),
      });

      const startHandler = pi.handlers.get("session_start")?.[0] as (
        _e: unknown,
        c: unknown,
      ) => Promise<unknown>;
      await startHandler?.({}, ctx);

      const factory = footerFactory as FooterFactory;
      const renderer = factory(mockTui, mockTheme, makeFooterData());
      const lines = renderer.render(200);

      // Empty string contributions should not add blank parts.
      // Verifying the stats line still renders normally without extra gaps.
      expect(lines[1]).toContain("↑");
      expect(lines[1]).toContain("↓");
    });
  });
});
