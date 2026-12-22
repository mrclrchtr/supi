import {
  type Theme,
  ToolExecutionComponent,
  type ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import { type Component, stripTerminalSequences, type TUI } from "@earendil-works/pi-tui";
import { createMarkingTheme, decodeMarkers } from "./marked-theme.ts";
import { RUNNING_PREVIEW, type RunningPreviewState } from "./running-preview.ts";

/** Render width bounds; the default is the terminal width clamped to them, or 100 without one. */
export const TUI_RENDER_MIN_WIDTH = 20;
export const TUI_RENDER_MAX_WIDTH = 400;
export const TUI_RENDER_DEFAULT_WIDTH = 100;

/** Output formats: visible text, raw terminal colors, or theme-token markers. */
export const TUI_RENDER_FORMATS = ["plain", "ansi", "marked"] as const;
export type TuiRenderFormat = (typeof TUI_RENDER_FORMATS)[number];

/** Whether a renderer slot used the tool's own renderer or Pi's generic fallback. */
export const RENDERER_SOURCES = ["custom", "fallback"] as const;
export type RendererSource = (typeof RENDERER_SOURCES)[number];

/** Renderer slots of one transcript row. */
export const RENDERER_SLOTS = ["call", "result"] as const;
export type RendererSlot = (typeof RENDERER_SLOTS)[number];

/** How Pi frames the row: its own box, the tool's own framing, or the generic fallback text. */
export const SHELL_KINDS = ["default", "self", "fallback"] as const;
export type ShellKind = (typeof SHELL_KINDS)[number];

/** Theme background tokens of a row's frame. */
export const SHELL_BACKGROUNDS = ["toolSuccessBg", "toolErrorBg", "toolPendingBg"] as const;
export type ShellBackground = (typeof SHELL_BACKGROUNDS)[number];

/** Stored result fields the TUI passes to a result renderer. */
export interface StoredToolResult {
  content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
  details?: unknown;
}

/** Data needed to draw a row, independent of how the caller selected it. */
export interface CaptureSelection {
  toolName: string;
  toolCallId: string;
  /** Call arguments, or `{}` when the call is not on the branch. */
  args: Record<string, unknown>;
  result: StoredToolResult;
  isError: boolean;
  durationMs?: number;
}

/** Frame facts of a captured row. */
export interface ShellFacts {
  kind: ShellKind;
  /** Theme background token of the frame; absent when the tool draws its own frame. */
  background?: ShellBackground;
}

/** One stored call and result plus the view to render it in. */
export interface CaptureInput {
  selection: CaptureSelection;
  running?: { elapsedMs: number };
  /** Resolved renderers; `undefined` when Pi draws the tool with its generic fallback. */
  renderers: ToolRenderers | undefined;
  /** Live theme, wrapped for `marked` output. */
  theme: Theme;
  format: TuiRenderFormat;
  width: number;
  expanded: boolean;
  cwd: string;
  /** Pi's `outputPad` setting, which the default frame applies. */
  outputPad: number;
}

/** Rendered lines and how Pi produced them. */
export interface CaptureResult {
  lines: string[];
  /** Simulation facts for the captured frame, absent for stored results. */
  running?: RunningPreviewState[typeof RUNNING_PREVIEW];
  /**
   * Lines the result renderer drew, without frame or call header, in the same format as
   * `lines`. Empty when Pi drew the row as one generic fallback block.
   */
  resultLines: string[];
  renderer: { call: RendererSource; result: RendererSource | "not-rendered" };
  shell: ShellFacts;
  /** Renderer exceptions; Pi then draws that slot with its generic fallback. */
  rendererErrors: Array<{ slot: RendererSlot; message: string }>;
  notes: string[];
}

// The component calls `requestRender()` on state changes; a captured row never repaints.
const NO_REPAINT_UI = { requestRender: () => undefined } as unknown as TUI;

type RendererErrors = CaptureResult["rendererErrors"];

function recordFailure<T>(errors: RendererErrors, slot: RendererSlot, render: () => T): T {
  try {
    return render();
  } catch (error) {
    errors.push({ slot, message: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

interface Instrumented {
  definition: ToolRenderers;
  /** Result component from the latest successful result render. */
  lastResult(): Component | undefined;
}

/** Record renderer exceptions and, when `theme` is set, pass it instead of Pi's theme. */
function instrument(
  renderers: ToolRenderers,
  theme: Theme | undefined,
  errors: RendererErrors,
  running: CaptureResult["running"],
): Instrumented {
  const { renderCall } = renderers;
  const renderResult = running ? undefined : renderers.renderResult;
  let lastResult: Component | undefined;
  const definition: ToolRenderers = {
    renderShell: renderers.renderShell,
    renderCall:
      renderCall &&
      ((args, piTheme, context) => {
        if (running) {
          running.applied = false;
          Object.assign(context.state, { [RUNNING_PREVIEW]: running });
        }
        return recordFailure(errors, "call", () => renderCall(args, theme ?? piTheme, context));
      }),
    renderResult:
      renderResult &&
      ((result, options, piTheme, context) => {
        lastResult = undefined;
        const component = recordFailure(errors, "result", () =>
          renderResult(result, options, theme ?? piTheme, context),
        );
        lastResult = component;
        return component;
      }),
  };
  return { definition, lastResult: () => lastResult };
}

function describeShell(
  renderers: ToolRenderers | undefined,
  background: ShellBackground,
): ShellFacts {
  if (!renderers) return { kind: "fallback", background };
  if (renderers.renderShell === "self") return { kind: "self" };
  return { kind: "default", background };
}

function markedNotes(renderer: CaptureResult["renderer"], shell: ShellFacts): string[] {
  const notes = [
    "Markers cover styling through the renderer's theme argument. Text Pi styles with its global theme (for example Markdown) has no markers.",
  ];
  if (shell.background) notes.push(`The frame background (${shell.background}) is not marked.`);
  if (renderer.call === "fallback" || renderer.result === "fallback") {
    notes.push("Pi's generic fallback rendering uses its global theme, so it has no markers.");
  }
  return notes;
}

/** Drive a fresh Pi row to the requested frame and snapshot it before cleanup. */
function drawRow(input: CaptureInput) {
  const { renderers, format, selection } = input;
  const rendererErrors: RendererErrors = [];
  const running = input.running && { elapsedMs: input.running.elapsedMs, applied: false };
  const instrumented =
    renderers &&
    instrument(
      renderers,
      format === "marked" ? createMarkingTheme(input.theme) : undefined,
      rendererErrors,
      running,
    );
  const definition = instrumented?.definition;
  const component = new ToolExecutionComponent(
    selection.toolName,
    selection.toolCallId,
    running ? structuredClone(selection.args) : selection.args,
    { showImages: false, outputPad: input.outputPad },
    definition,
    NO_REPAINT_UI,
    input.cwd,
  );
  try {
    component.setArgsComplete();
    component.markExecutionStarted();
    // Stop before the first result update: even an empty partial can start native timers.
    if (!running) {
      component.updateResult({
        content: selection.result.content,
        details: selection.result.details,
        isError: selection.isError,
        ...(selection.durationMs === undefined ? {} : { durationMs: selection.durationMs }),
      });
    }
    component.setExpanded(input.expanded);
    const raw = [...component.render(input.width)];
    const preview = running && { ...running, applied: running.applied && !rendererErrors.length };
    return { raw, preview, rendererErrors, resultComponent: instrumented?.lastResult() };
  } finally {
    // Let call renderers release row resources. No result renderer runs during cleanup.
    if (running) component.updateResult({ content: [], isError: false });
  }
}

/**
 * Capture the transcript row without images. Plain and marked output strip terminal
 * sequences and trailing padding; ANSI keeps the rendered lines unchanged.
 */
export function captureToolRow(input: CaptureInput): CaptureResult {
  const { renderers, format, selection } = input;
  const { raw, preview, rendererErrors, resultComponent } = drawRow(input);
  // The component re-renders on each state change; report each failing slot once.
  const uniqueErrors = [...new Map(rendererErrors.map((error) => [error.slot, error])).values()];
  const toFormat = (rendered: readonly string[]): string[] =>
    format === "ansi"
      ? [...rendered]
      : rendered.map((line) =>
          stripTerminalSequences(format === "marked" ? decodeMarkers(line) : line).trimEnd(),
        );
  const lines = toFormat(raw);
  // Pi's default frame pads each side by `outputPad`; a self-drawn row gets the full width.
  const innerWidth =
    renderers?.renderShell === "self" ? input.width : input.width - 2 * input.outputPad;
  const resultLines = resultComponent
    ? toFormat(resultComponent.render(Math.max(1, innerWidth)))
    : [];
  const renderer = {
    call: renderers?.renderCall ? "custom" : "fallback",
    result: preview ? "not-rendered" : renderers?.renderResult ? "custom" : "fallback",
  } as const;
  const shell = describeShell(
    renderers,
    preview ? "toolPendingBg" : selection.isError ? "toolErrorBg" : "toolSuccessBg",
  );
  const notes = format === "marked" ? markedNotes(renderer, shell) : [];
  if (preview) {
    notes.push("Simulated call only, not a stream recording or a test of live timer updates.");
    if (!preview.applied)
      notes.push("This view cannot simulate elapsed time. Only the started call is shown.");
  }
  return {
    lines,
    resultLines,
    renderer,
    shell,
    rendererErrors: uniqueErrors,
    ...(preview && { running: preview }),
    notes,
  };
}
