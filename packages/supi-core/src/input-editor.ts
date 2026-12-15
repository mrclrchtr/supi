import { CustomEditor, type KeybindingsManager } from "@earendil-works/pi-coding-agent";
import {
  CURSOR_MARKER,
  type EditorOptions,
  type EditorTheme,
  matchesKey,
  type TUI,
  type TuiMouseEvent,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

/** Main editor interactions used by suggestion generation. */
export interface GhostTextCallbacks {
  onAccept: (suggestion: string) => void;
  onDismiss: () => void;
  onInput?: () => void;
}

/** Only the main editor receives frame options and suggestion callbacks. */
interface InputEditorOptions extends EditorOptions {
  callbacks?: GhostTextCallbacks;
  /** Whether to show the frame initially. */
  inputFrame?: boolean;
  /** Only the main editor supplies a styled, single-cell prompt. */
  renderPrompt?: () => string;
}

const LEFT_WIDTH = 4; // "│ π "
const FRAME_WIDTH = LEFT_WIDTH + 2; // trailing " │"

/** Pi editor with optional frame around the editable lines, but not the completion menu. */
export class GhostTextEditor extends CustomEditor {
  private readonly renderPrompt: (() => string) | undefined;
  private inputFrame: boolean;
  private bottomBorder = "";
  private suggestion: string | null = null;
  private isSuppressed = false;
  private readonly callbacks?: GhostTextCallbacks;

  constructor(
    tui: TUI,
    theme: EditorTheme,
    keybindings: KeybindingsManager,
    options: InputEditorOptions,
  ) {
    const { callbacks, renderPrompt, inputFrame = false, ...editorOptions } = options;
    const customEditorOptions = {
      ...editorOptions,
      embedWorkingStatus: true,
    };
    super(tui, theme, keybindings, customEditorOptions);
    this.callbacks = callbacks;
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

  /** Translate to Pi’s inner columns: the left border, spaces and single-cell π occupy four cells. */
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

  /** Extend Pi's existing borders with corners; rows after the bottom border belong to autocomplete. */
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

  // ── Ghost text API ──────────────────────────────────────────

  setSuggestion(suggestion: string | null): void {
    this.suggestion = suggestion;
    this.isSuppressed = suggestion !== null && this.getText() !== "";
    this.tui.requestRender();
  }

  /** Whether a suggestion is set, including one suppressed by editor text. */
  hasSuggestion(): boolean {
    return this.suggestion !== null;
  }

  clearGhost(): void {
    this.suggestion = null;
    this.isSuppressed = false;
    this.tui.requestRender();
  }

  // ── Input handling ──────────────────────────────────────────

  override handleInput(data: string): void {
    if (this.suggestion && !this.isSuppressed && !this.isShowingAutocomplete()) {
      // Use Pi's matchesKey (not raw escape sequences) — it handles
      // CSI (\x1b[C), SS3 (\x1bOC), and Kitty keyboard protocol correctly.
      if (matchesKey(data, "right") || matchesKey(data, "tab")) {
        // Keep the accepted suggestion, suppressed by the inserted text, so
        // clearing the editor restores it like any other edit.
        this.insertTextAtCursor(this.suggestion);
        this.callbacks?.onAccept(this.suggestion);
        return;
      }
      if (matchesKey(data, "escape")) {
        this.clearGhost();
        this.callbacks?.onDismiss();
        return;
      }
    } else if (!this.suggestion) {
      this.callbacks?.onInput?.();
    }

    super.handleInput(data);
    this.syncSuppression();
  }

  override setText(text: string): void {
    super.setText(text);
    this.syncSuppression();
  }

  override insertTextAtCursor(text: string): void {
    super.insertTextAtCursor(text);
    this.syncSuppression();
  }

  private syncSuppression(): void {
    if (!this.suggestion) return;

    const isSuppressed = this.getText() !== "";
    if (isSuppressed === this.isSuppressed) return;

    this.isSuppressed = isSuppressed;
    this.tui.requestRender();
  }

  // ── Rendering ───────────────────────────────────────────────

  private renderInput(width: number): string[] {
    const lines = super.render(width);
    // Extra ghost rows would shift the menu away from Pi's mouse hit targets.
    if (!this.suggestion || this.isSuppressed || !this.focused || this.isShowingAutocomplete()) {
      return lines;
    }

    const markerIndex = findCursorMarkerLine(lines);
    if (markerIndex === -1) return lines;

    const markerLine = lines[markerIndex];
    if (!markerLine) return lines;

    const ghost = `\x1b[2m${this.suggestion}\x1b[0m`;
    const wrapped = wrapTextWithAnsi(`${markerLine.trimEnd()}${ghost}`, width);
    return [...lines.slice(0, markerIndex), ...wrapped, ...lines.slice(markerIndex + 1)];
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

function findCursorMarkerLine(lines: string[]): number {
  return lines.findIndex((line) => line.includes(CURSOR_MARKER));
}
