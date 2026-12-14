import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Hoisted mocks ──────────────────────────────────────────────────────────

const mockRegisterSettings = vi.hoisted(() => vi.fn());
const mockGeneratorStart = vi.hoisted(() => vi.fn());
const mockGeneratorDismiss = vi.hoisted(() => vi.fn());
const mockGeneratorReset = vi.hoisted(() => vi.fn());
const mockSpinnerStart = vi.hoisted(() => vi.fn());
const mockSpinnerStop = vi.hoisted(() => vi.fn());

const mockSuggestionGenerator = vi.hoisted(
  () =>
    class {
      start = mockGeneratorStart;
      dismiss = mockGeneratorDismiss;
      reset = mockGeneratorReset;
    },
);

const mockStatusSpinner = vi.hoisted(
  () =>
    class {
      start = mockSpinnerStart;
      stop = mockSpinnerStop;
    },
);

vi.mock("../../src/config/settings.ts", () => ({
  registerPromptSuggestionsSettings: mockRegisterSettings,
}));

vi.mock("../../src/generation/generator.ts", () => ({
  SuggestionGenerator: mockSuggestionGenerator,
}));

vi.mock("@mrclrchtr/supi-core/api", () => ({
  StatusSpinner: mockStatusSpinner,
}));

import { createPiMock } from "@mrclrchtr/supi-test-utils";
import extension from "../../src/extension.ts";

// ── Helpers ────────────────────────────────────────────────────────────────

function setup() {
  type Factory = NonNullable<ReturnType<ExtensionContext["ui"]["getEditorComponent"]>>;
  let editor: ReturnType<Factory>;
  const pi = createPiMock();

  const ctx = {
    cwd: "/fake/project",
    mode: "tui",
    ui: {
      getEditorComponent: () => undefined,
      setEditorComponent: vi.fn((factory: Factory) => {
        editor = factory(
          { terminal: { rows: 40 }, requestRender: vi.fn() } as never,
          { borderColor: (text: string) => text } as never,
          { matches: () => false, getKeys: () => [] } as never,
        );
        Object.assign(editor, { focused: true });
      }),
      getEditorText: vi.fn(() => ""),
      setStatus: vi.fn(),
    },
    sessionManager: {
      getBranch: vi.fn(() => []),
    },
  };

  extension(pi);

  return { handlers: pi.handlers, ctx, getEditor: () => editor };
}

function getHandler(
  handlers: Map<string, Array<(...args: unknown[]) => unknown>>,
  event: string,
): (...args: unknown[]) => unknown {
  const list = handlers.get(event);
  if (!list || list.length === 0) {
    throw new Error(`No handler registered for event "${event}"`);
  }
  return (...args) => {
    for (const handler of list) handler(...args);
  };
}

function setLastAssistant(
  ctx: ReturnType<typeof setup>["ctx"],
  text: string,
  stopReason = "stop",
): void {
  (ctx.sessionManager.getBranch as ReturnType<typeof vi.fn>).mockReturnValue([
    {
      type: "message",
      message: {
        role: "assistant",
        stopReason,
        content: [{ type: "text", text }],
      },
    },
  ]);
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe("supi-prompt-suggestions extension lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Handler registration ──────────────────────────────────

  it("registers settings on load", () => {
    setup();
    expect(mockRegisterSettings).toHaveBeenCalledWith(expect.anything(), expect.any(Function));
  });

  it("resets generation after settings persistence", () => {
    setup();
    const afterPersist = mockRegisterSettings.mock.calls[0]?.[1] as () => void;

    afterPersist();

    expect(mockGeneratorReset).toHaveBeenCalledOnce();
  });

  it("registers session_start handler", () => {
    const { handlers } = setup();
    expect(handlers.has("session_start")).toBe(true);
  });

  it("registers agent_settled handler", () => {
    const { handlers } = setup();
    expect(handlers.has("agent_settled")).toBe(true);
  });

  it("registers agent_start handler", () => {
    const { handlers } = setup();
    expect(handlers.has("agent_start")).toBe(true);
  });

  it("registers session_shutdown handler", () => {
    const { handlers } = setup();
    expect(handlers.has("session_shutdown")).toBe(true);
  });

  // ── session_start ─────────────────────────────────────────

  it("installs editor on session_start", () => {
    const { handlers, ctx } = setup();
    const handler = getHandler(handlers, "session_start");

    handler({}, ctx);

    expect(ctx.ui.setEditorComponent).toHaveBeenCalled();
  });

  it("does not install editor outside TUI mode", () => {
    const { handlers, ctx } = setup();
    ctx.mode = "json";
    const handler = getHandler(handlers, "session_start");

    handler({}, ctx);

    expect(ctx.ui.setEditorComponent).not.toHaveBeenCalled();
  });

  // ── agent_settled → suggestion generation ─────────────────

  it("starts suggestion generation on agent_settled with assistant text", () => {
    const { handlers, ctx } = setup();
    // Simulate session_start first to initialize spinner + editor
    const startHandler = getHandler(handlers, "session_start");
    startHandler({}, ctx);
    setLastAssistant(ctx, "The bug is in the parser module.");

    const settledHandler = getHandler(handlers, "agent_settled");
    settledHandler({}, ctx);

    expect(mockGeneratorStart).toHaveBeenCalled();
  });

  it("skips generation when last assistant text is empty", () => {
    const { handlers, ctx } = setup();
    const startHandler = getHandler(handlers, "session_start");
    startHandler({}, ctx);
    setLastAssistant(ctx, "   ");

    const settledHandler = getHandler(handlers, "agent_settled");
    settledHandler({}, ctx);

    expect(mockGeneratorStart).not.toHaveBeenCalled();
  });

  it("skips generation when the assistant did not complete normally", () => {
    const { handlers, ctx } = setup();
    const startHandler = getHandler(handlers, "session_start");
    startHandler({}, ctx);
    setLastAssistant(ctx, "Partial output", "aborted");

    const settledHandler = getHandler(handlers, "agent_settled");
    settledHandler({}, ctx);

    expect(mockGeneratorStart).not.toHaveBeenCalled();
  });

  it("skips generation outside TUI mode", () => {
    const { handlers, ctx } = setup();
    ctx.mode = "json";

    const settledHandler = getHandler(handlers, "agent_settled");
    settledHandler({}, ctx);

    expect(mockGeneratorStart).not.toHaveBeenCalled();
  });

  it("skips generation when the editor already has text", () => {
    const { handlers, ctx } = setup();
    (ctx.ui.getEditorText as ReturnType<typeof vi.fn>).mockReturnValue("draft prompt");
    const startHandler = getHandler(handlers, "session_start");
    startHandler({}, ctx);
    setLastAssistant(ctx, "The bug is in the parser module.");

    const settledHandler = getHandler(handlers, "agent_settled");
    settledHandler({}, ctx);

    expect(mockGeneratorStart).not.toHaveBeenCalled();
  });

  it("aborts in-flight generation when the user types before a suggestion is ready", () => {
    const { handlers, ctx, getEditor } = setup();
    const startHandler = getHandler(handlers, "session_start");
    startHandler({}, ctx);

    setLastAssistant(ctx, "The bug is in the parser module.");
    const settledHandler = getHandler(handlers, "agent_settled");
    settledHandler({}, ctx);

    const callbacks = mockGeneratorStart.mock.calls[0][2] as {
      onStatus: (status: { kind: "generating" }) => void;
    };
    callbacks.onStatus({ kind: "generating" });
    mockGeneratorDismiss.mockClear();
    mockSpinnerStop.mockClear();

    getEditor().handleInput("x");

    expect(mockGeneratorDismiss).toHaveBeenCalled();
    expect(mockSpinnerStop).toHaveBeenCalled();
  });

  // ── agent_start → clear ghost ─────────────────────────────

  it("dismisses generator and clears ghost on agent_start", () => {
    const { handlers, ctx, getEditor } = setup();
    const startHandler = getHandler(handlers, "session_start");
    startHandler({}, ctx);

    setLastAssistant(ctx, "Done");
    getHandler(handlers, "agent_settled")({}, ctx);
    mockGeneratorStart.mock.calls[0][2].onStatus({ kind: "ready", suggestion: "next step" });
    expect(getEditor().render(80).join("")).toContain("next step");
    const agentStartHandler = getHandler(handlers, "agent_start");
    agentStartHandler({}, ctx);

    expect(mockGeneratorDismiss).toHaveBeenCalled();
    expect(getEditor().render(80).join("")).not.toContain("next step");
    expect(mockSpinnerStop).toHaveBeenCalled();
  });

  // ── session_shutdown → cleanup ────────────────────────────

  it("cleans up on session_shutdown", () => {
    const { handlers, ctx } = setup();
    const startHandler = getHandler(handlers, "session_start");
    startHandler({}, ctx);

    const shutdownHandler = getHandler(handlers, "session_shutdown");
    shutdownHandler();

    expect(mockGeneratorReset).toHaveBeenCalled();
    expect(mockSpinnerStop).toHaveBeenCalled();
  });
});
