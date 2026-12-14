import {
  CustomEditor,
  type ExtensionAPI,
  type ExtensionContext,
  type KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  type EditorOptions,
  type EditorTheme,
  type TUI,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";

const INPUT_FRAME_EVENT = "supi:input:frame";

/** Register the main editor owner before session_start, independent of extension load order. */
export function registerInputFrameTarget(
  pi: ExtensionAPI,
  apply: (enabled: boolean) => void,
): void {
  pi.events.on(INPUT_FRAME_EVENT, (request) => {
    if (typeof request === "function") request(apply);
  });
}

/** Pi dispatches event listeners synchronously. An existing editor takes priority over a standalone frame. */
export function applyInputFrame(pi: ExtensionAPI, enabled: boolean): boolean {
  let handled = false;
  pi.events.emit(INPUT_FRAME_EVENT, (apply: (enabled: boolean) => void) => {
    handled = true;
    apply(enabled);
  });
  return handled;
}

/** Appearance shared by the standalone editor and the suggestion editor. */
export interface InputEditorOptions extends EditorOptions {
  /** Whether to show the frame initially. */
  inputFrame?: boolean;
  /** Only the main editor supplies a styled, single-cell prompt. */
  renderPrompt?: () => string;
}

const LEFT_WIDTH = 4; // "│ π "
const FRAME_WIDTH = LEFT_WIDTH + 2; // trailing " │"

/** Pi editor with optional frame around the editable lines, but not the completion menu. */
export class InputEditor extends CustomEditor {
  private readonly renderPrompt: (() => string) | undefined;
  private inputFrame: boolean;
  private bottomBorder = "";

  constructor(
    tui: TUI,
    theme: EditorTheme,
    keybindings: KeybindingsManager,
    options: InputEditorOptions,
  ) {
    const { renderPrompt, inputFrame = false, ...editorOptions } = options;
    const customEditorOptions = {
      ...editorOptions,
      embedWorkingStatus: true,
    };
    super(tui, theme, keybindings, customEditorOptions);
    this.renderPrompt = renderPrompt;
    this.inputFrame = inputFrame;
  }

  /** Toggle the frame without disturbing the current draft or history. */
  setInputFrame(enabled: boolean): void {
    this.inputFrame = enabled;
    this.tui.requestRender();
  }

  private isFramed(width: number): boolean {
    return this.inputFrame && !!this.renderPrompt && width >= FRAME_WIDTH + 4;
  }

  override handleMouse(event: TuiMouseEvent) {
    if (!this.isFramed(event.width)) return super.handleMouse(event);
    return super.handleMouse({
      ...event,
      x: event.x - LEFT_WIDTH,
      width: event.width - FRAME_WIDTH,
    });
  }

  /** Pi appends autocomplete rows after this border. Keep them outside the frame. */
  protected override renderBottomBorder(width: number, hiddenLineCount: number): string {
    this.bottomBorder = super.renderBottomBorder(width, hiddenLineCount);
    return this.bottomBorder;
  }

  override render(width: number): string[] {
    if (!this.renderPrompt || !this.isFramed(width)) return this.renderInput(width);

    const innerWidth = width - FRAME_WIDTH;
    const lines = this.renderInput(innerWidth);
    const bottom = lines.lastIndexOf(this.bottomBorder);
    const side = this.borderColor("│");
    const prompt = this.renderPrompt();
    return lines.map((line, index) => {
      if (index === 0) return this.borderColor("╭──") + line + this.borderColor("──╮");
      if (index === bottom) return this.borderColor("╰──") + line + this.borderColor("──╯");
      if (index > bottom) return " ".repeat(LEFT_WIDTH) + line;

      const padding = " ".repeat(Math.max(0, innerWidth - visibleWidth(line)));
      return `${side} ${index === 1 ? prompt : " "} ${line}${padding} ${side}`;
    });
  }

  /** Subclasses can decorate the inner rows before the frame is added. */
  protected renderInput(width: number): string[] {
    return super.render(width);
  }
}

/** Restore user prompt history when replacing Pi's editor with a fresh instance. */
export function seedInputHistory(editor: InputEditor, ctx: ExtensionContext): void {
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
