import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSuggestionWarning } from "../../src/generation/failure.ts";
import type {
  GenerationStatus,
  SuggestionCallbacks,
  SuggestionGenerator,
} from "../../src/generation/generator.ts";
import { SessionLifecycle } from "../../src/session.ts";

type EditorFactory = NonNullable<ReturnType<ExtensionContext["ui"]["getEditorComponent"]>>;

class ControlledGenerator {
  readonly start = vi.fn(
    (_ctx: ExtensionContext, _text: string, callbacks: SuggestionCallbacks) => {
      this.callbacks = callbacks;
    },
  );
  readonly dismiss = vi.fn();
  readonly reset = vi.fn();
  callbacks: SuggestionCallbacks | undefined;
}

function makeFixture() {
  const generator = new ControlledGenerator();
  const baseContext = makeCtx();
  let editorFactory: EditorFactory | undefined;
  const ctx = makeCtx({
    hasUI: true,
    mode: "tui",
    ui: {
      ...baseContext.ui,
      getEditorComponent: () => undefined,
      setEditorComponent: vi.fn((factory: EditorFactory | undefined) => {
        editorFactory = factory;
      }),
    },
    sessionManager: {
      getBranch: () => [
        {
          type: "message",
          message: {
            role: "assistant",
            stopReason: "stop",
            content: [{ type: "text", text: "assistant answer" }],
          },
        },
      ],
      getSessionId: () => "pi-session",
    },
  }) as unknown as ExtensionContext;
  const pi = createPiMock();
  const lifecycle = new SessionLifecycle(generator as unknown as SuggestionGenerator, pi);
  for (const handler of pi.getHandlers("session_start")) handler({}, ctx);
  lifecycle.onStart(ctx);
  if (!editorFactory) throw new Error("Missing custom editor factory");
  const editor = createEditor(editorFactory);

  lifecycle.onAgentSettled(ctx);
  if (!generator.callbacks) throw new Error("Missing generator callbacks");
  return { ctx, editor, generator, lifecycle, callbacks: generator.callbacks };
}

function emit(callbacks: SuggestionCallbacks, status: GenerationStatus): void {
  callbacks.onStatus(status);
}

/** Create an editor through the installed factory with minimal TUI collaborators. */
function createEditor(factory: EditorFactory) {
  const tui = { terminal: { rows: 40 }, requestRender: vi.fn() };
  const editorTheme = {
    borderColor: (text: string) => text,
    selectList: {
      selectedPrefix: (text: string) => text,
      selectedText: (text: string) => text,
      description: (text: string) => text,
      scrollInfo: (text: string) => text,
      noMatch: (text: string) => text,
      selectedDescription: (text: string) => text,
      selectedScrollInfo: (text: string) => text,
      cursor: ">",
      paddingLeft: 2,
    },
  };
  const keybindings = { matches: () => false, getKeys: () => [] };
  return Object.assign(factory(tui as never, editorTheme as never, keybindings as never), {
    focused: true,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  resetDebugRegistry();
});

function treeInvalidations() {
  return getDebugEvents({ source: "prompt-suggestions", category: "generation.invalidated" })
    .events;
}

describe("SessionLifecycle suggestion notifications", () => {
  it.each(["frame", "suggestions"])(
    "shares one main editor with %s registered first",
    async (first) => {
      // Extras bundles a different copy of core than the statically imported SessionLifecycle.
      vi.resetModules();
      const { registerInputFrame } = await import("@mrclrchtr/supi-core/input");
      const extras = createPiMock();
      const suggestions = createPiMock();
      suggestions.events = extras.events;
      const frame = () => registerInputFrame(extras, () => false);
      let setFrame = first === "frame" ? frame() : undefined;
      const generator = new ControlledGenerator();
      const base = makeCtx();
      const branch = [
        {
          type: "message",
          message: {
            role: "user",
            content: [{ type: "text", text: "seeded editor history" }],
          },
        },
        {
          type: "message",
          message: {
            role: "assistant",
            stopReason: "stop",
            content: [{ type: "text", text: "assistant answer" }],
          },
        },
      ];
      let editorFactory: EditorFactory | undefined;
      const ctx = makeCtx({
        hasUI: true,
        mode: "tui",
        ui: {
          ...base.ui,
          getEditorComponent: () => undefined,
          setEditorComponent: vi.fn((factory: EditorFactory | undefined) => {
            editorFactory = factory;
          }),
        },
        sessionManager: {
          getBranch: () => branch,
          getSessionId: () => "pi-session",
        },
      }) as unknown as ExtensionContext;
      const lifecycle = new SessionLifecycle(
        generator as unknown as SuggestionGenerator,
        suggestions,
      );
      setFrame ??= frame();
      lifecycle.onStart(ctx);
      await extras.emit("session_start", {}, ctx);
      await suggestions.emit("session_start", {}, ctx);
      expect(ctx.ui.setEditorComponent).toHaveBeenCalledOnce();
      if (!editorFactory) throw new Error("Missing custom editor factory");

      const mainEditor = createEditor(editorFactory);
      const embeddedEditor = createEditor(editorFactory);
      lifecycle.onAgentSettled(ctx);
      generator.callbacks?.onStatus({ kind: "ready", suggestion: "main editor suggestion" });

      expect(mainEditor.render(80).join("\n")).not.toContain("π");
      setFrame(true);
      const main = mainEditor.render(80).join("\n");
      const embedded = embeddedEditor.render(80).join("\n");
      expect(main).toContain("main editor suggestion");
      expect(main).toContain("π");
      expect(embedded).not.toContain("main editor suggestion");
      expect(embedded).not.toContain("π");

      mainEditor.setText("unfinished draft");
      setFrame(false);
      expect(mainEditor.getText()).toBe("unfinished draft");
      expect(mainEditor.render(80).join("\n")).not.toContain("π");
      mainEditor.setText("");

      embeddedEditor.handleInput("\u001b[A");
      mainEditor.handleInput("\u001b[A");
      expect(embeddedEditor.getText()).toBe("");
      expect(mainEditor.getText()).toBe("seeded editor history");

      mainEditor.setText("");
      expect(mainEditor.render(80).join("")).toContain("main editor suggestion");
      await extras.emit("session_shutdown", {}, ctx);
      await suggestions.emit("session_shutdown", {}, ctx);
      expect(mainEditor.render(80).join("")).not.toContain("main editor suggestion");
    },
  );

  it("renders one bounded warning and clears the spinner", () => {
    const { ctx, callbacks } = makeFixture();
    const warning = createSuggestionWarning("provider/model", "authentication");

    emit(callbacks, { kind: "generating" });
    emit(callbacks, { kind: "error", warning });

    expect(ctx.ui.notify).toHaveBeenCalledOnce();
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "Prompt suggestion unavailable for provider/model: authentication failed",
      "warning",
    );
    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("supi-prompt-suggestions", undefined);
  });

  it("formats a safe HTTP status in a warning", () => {
    const { ctx, callbacks } = makeFixture();

    emit(callbacks, {
      kind: "error",
      warning: createSuggestionWarning("provider/model", {
        kind: "billing",
        httpStatus: 401,
        summary: "billing failed",
      }),
    });

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "Prompt suggestion unavailable for provider/model: billing failed (HTTP 401)",
      "warning",
    );
  });

  it("keeps empty, idle, and cancellation statuses quiet", () => {
    const { ctx, callbacks } = makeFixture();

    emit(callbacks, { kind: "generating" });
    emit(callbacks, { kind: "idle" });
    emit(callbacks, { kind: "ready", suggestion: "" });

    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it.each([
    [
      "session start",
      (fixture: ReturnType<typeof makeFixture>) => fixture.lifecycle.onStart(fixture.ctx),
    ],
    [
      "settings change",
      (fixture: ReturnType<typeof makeFixture>) => fixture.lifecycle.onSettingsChanged(),
    ],
    ["agent start", (fixture: ReturnType<typeof makeFixture>) => fixture.lifecycle.onAgentStart()],
    ["shutdown", (fixture: ReturnType<typeof makeFixture>) => fixture.lifecycle.onShutdown()],
  ])("ignores a late status after %s", (_name, invalidate) => {
    const fixture = makeFixture();
    invalidate(fixture);
    emit(fixture.callbacks, {
      kind: "error",
      warning: createSuggestionWarning("provider/model", "request"),
    });

    expect(fixture.ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("never delivers a suggestion started before tree navigation", () => {
    configureDebugRegistry({ enabled: true, persistLevel: "debug" });
    const fixture = makeFixture();
    emit(fixture.callbacks, { kind: "generating" });

    fixture.lifecycle.onTreeNavigated(fixture.ctx);
    emit(fixture.callbacks, { kind: "ready", suggestion: "answer to the left branch" });

    expect(fixture.generator.dismiss).toHaveBeenCalledOnce();
    expect(fixture.editor.render(80).join("\n")).not.toContain("answer to the left branch");
    expect(treeInvalidations().map((event) => event.data)).toEqual([
      { reason: "tree-navigation", pending: true, shown: false },
    ]);
  });

  it("clears a shown suggestion on tree navigation", () => {
    const fixture = makeFixture();
    emit(fixture.callbacks, { kind: "ready", suggestion: "answer to the left branch" });
    expect(fixture.editor.render(80).join("\n")).toContain("answer to the left branch");

    configureDebugRegistry({ enabled: true, persistLevel: "debug" });
    fixture.lifecycle.onTreeNavigated(fixture.ctx);

    expect(fixture.editor.render(80).join("\n")).not.toContain("answer to the left branch");
    expect(treeInvalidations().map((event) => event.data)).toEqual([
      { reason: "tree-navigation", pending: false, shown: true },
    ]);

    // A second navigation has nothing left to invalidate and records nothing.
    fixture.lifecycle.onTreeNavigated(fixture.ctx);
    expect(treeInvalidations()).toHaveLength(1);
  });

  it("starts no generation on agent_settled during an active side run", () => {
    const fixture = makeFixture();
    fixture.generator.start.mockClear();

    fixture.lifecycle.onSideRunStart();
    fixture.lifecycle.onAgentSettled(fixture.ctx);
    expect(fixture.generator.start).not.toHaveBeenCalled();

    fixture.lifecycle.onSideRunEnd();
    fixture.lifecycle.onAgentSettled(fixture.ctx);
    expect(fixture.generator.start).toHaveBeenCalledOnce();
  });

  it("clears side runs whose end was lost on session replacement", () => {
    const fixture = makeFixture();
    fixture.generator.start.mockClear();

    fixture.lifecycle.onSideRunStart();
    fixture.lifecycle.onShutdown();
    fixture.lifecycle.onStart(fixture.ctx);
    fixture.lifecycle.onAgentSettled(fixture.ctx);

    expect(fixture.generator.start).toHaveBeenCalledOnce();
  });

  it("resets the generator on session start, shutdown, and settings change", () => {
    const fixture = makeFixture();
    fixture.lifecycle.onSettingsChanged();
    fixture.lifecycle.onShutdown();
    fixture.lifecycle.onStart(fixture.ctx);

    expect(fixture.generator.reset).toHaveBeenCalledTimes(4);
  });
});
