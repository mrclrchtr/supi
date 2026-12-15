import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type GhostTextCallbacks, GhostTextEditor } from "./input-editor.ts";

export type { GhostTextCallbacks } from "./input-editor.ts";

const INPUT_EVENT = "supi:input:owner";

/** Register the frame preference and return a live switch that preserves the current draft. */
export function registerInputFrame(
  pi: ExtensionAPI,
  read: (ctx: ExtensionContext) => boolean,
): (enabled: boolean) => void {
  const owner = inputOwner(pi);
  owner.readFrame = read;
  return (enabled) => owner.setFrame(enabled);
}

/** Deliver suggestions to the main editor only, including after a session switch. */
export function registerInputSuggestions(pi: ExtensionAPI, callbacks: GhostTextCallbacks) {
  const owner = inputOwner(pi);
  owner.callbacks = callbacks;
  return {
    setSuggestion: (text: string) => owner.editor?.setSuggestion(text),
    clearGhost: () => owner.editor?.clearGhost(),
    hasSuggestion: () => owner.editor?.hasSuggestion() ?? false,
  };
}

/**
 * Pi dispatches bus listeners synchronously. Discover the owner during extension load,
 * even when each extension bundles its own copy of core. Pi disposes listeners on reload.
 */
function inputOwner(pi: ExtensionAPI): InputOwner {
  let existing: InputOwner | undefined;
  pi.events.emit(INPUT_EVENT, (owner: InputOwner) => {
    existing = owner;
  });
  if (existing) return existing;

  const owner = new InputOwner();
  pi.events.on(INPUT_EVENT, (receive) => {
    if (typeof receive === "function") receive(owner);
  });
  pi.on("session_start", (_event, ctx) => owner.start(ctx));
  pi.on("session_shutdown", () => owner.stop());
  return owner;
}

class InputOwner {
  readFrame?: (ctx: ExtensionContext) => boolean;
  callbacks?: GhostTextCallbacks;
  editor?: GhostTextEditor;
  private context?: ExtensionContext;
  private factory?: ReturnType<ExtensionContext["ui"]["getEditorComponent"]>;

  start(ctx: ExtensionContext): void {
    this.stop();
    if (ctx.mode !== "tui") return;
    this.context = ctx;
    this.setFrame(this.readFrame?.(ctx) ?? false);
  }

  stop(): void {
    this.editor?.clearGhost();
    this.context = undefined;
    this.editor = undefined;
  }

  setFrame(enabled: boolean): void {
    const ctx = this.context;
    if (!ctx) return;
    if (this.editor) {
      this.editor.setInputFrame(enabled);
      return;
    }
    // A cosmetic frame alone must not replace another extension's editor.
    if (!this.callbacks) {
      const current = ctx.ui.getEditorComponent();
      if (current && current !== this.factory) return;
      if (!enabled) {
        if (current) ctx.ui.setEditorComponent(undefined);
        return;
      }
    }

    // Pi invokes the factory synchronously for the main editor, then reuses it for forms.
    let main = true;
    this.factory = (tui, theme, keybindings) => {
      if (!main) return new GhostTextEditor(tui, theme, keybindings, {});
      main = false;
      const editor = new GhostTextEditor(tui, theme, keybindings, {
        inputFrame: enabled,
        renderPrompt: () => ctx.ui.theme.bold(ctx.ui.theme.fg("accent", "π")),
        callbacks: this.callbacks,
      });
      seedInputHistory(editor, ctx);
      this.editor = editor;
      return editor;
    };
    ctx.ui.setEditorComponent(this.factory);
  }
}

/** Restore user prompt history when replacing Pi's editor with a fresh instance. */
function seedInputHistory(editor: GhostTextEditor, ctx: ExtensionContext): void {
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== "message" || entry.message.role !== "user") continue;
    const content = entry.message.content;
    const text =
      typeof content === "string"
        ? content
        : content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n");
    if (text.trim()) editor.addToHistory(text.trim());
  }
}
