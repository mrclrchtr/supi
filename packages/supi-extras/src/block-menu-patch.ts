/**
 * Block Menu patch for pi-tui's `Markdown` component.
 *
 * Pi offers no extension hook into rendered code blocks, so this module patches
 * `Markdown.prototype.render` and adds `Markdown.prototype.handleMouse`. Block
 * positions come from private Markdown state; see `block-menu-layout.ts`.
 *
 * The patch is installed once per process. Patched methods delegate to the
 * controller stored under `CONTROLLER_KEY`, so `/reload` swaps the controller
 * without stacking patches.
 */
import {
  Markdown,
  sliceByColumn,
  stripTerminalSequences,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {
  computeLayout,
  fencedContent,
  internals,
  originalSlice,
  type RenderLayout,
} from "./block-menu-layout.ts";

type MenuPhase = "menu" | "copied";

interface MenuState {
  md: Markdown;
  block: number;
  phase: MenuPhase;
}

/** Clickable label range on a fence line, in local columns. */
interface Control {
  kind: "open" | "copy" | "esc";
  start: number;
  end: number;
}

interface Decorated {
  lines: readonly string[];
  key: string;
  output: readonly string[];
  /** Controls per block index, valid for `output`. */
  controls: Map<number, Control[]>;
}

/** Styling for Block Menu labels; supplied from Pi's active theme. */
export interface BlockMenuStyle {
  open(text: string): string;
  item(text: string): string;
  muted(text: string): string;
  success(text: string): string;
}

/** Collaborators the controller needs from the extension. */
export interface BlockMenuHost {
  copy(text: string): Promise<void>;
  requestRender(): void;
  notifyError(message: string): void;
}

const CONTROLLER_KEY = Symbol.for("supi.blockMenu.controller");
const PATCHED_KEY = Symbol.for("supi.blockMenu.patched");
const COPIED_MS = 1500;
const OPEN_LABEL = "⋯";
const COPY_LABEL = " copy ";
const ESC_LABEL = "esc";
const COPIED_LABEL = "✓ copied";

interface RenderedLabel {
  text: string;
  width: number;
  controls: Control[];
}

type GlobalWithController = typeof globalThis & { [CONTROLLER_KEY]?: BlockMenuController };

/**
 * Place a label at the right end of a fence line. A long language tag is cut
 * with `…` so the label still fits; returns undefined when even the backticks
 * leave no room.
 */
function placeLabel(
  line: string,
  width: number,
  paddingX: number,
  rendered: RenderedLabel,
): { col: number; rendered: RenderedLabel; text: string } | undefined {
  const col = width - paddingX - rendered.width;
  const plain = stripTerminalSequences(line);
  const fenceEnd = plain.indexOf("```") + 3;
  if (fenceEnd < 3 || col < fenceEnd + 2) return undefined;
  const fenceWidth = visibleWidth(plain.trimEnd());
  const prefix =
    col > fenceWidth ? sliceByColumn(line, 0, col) : `${sliceByColumn(line, 0, col - 2)}\x1b[0m… `;
  // Keep the tail of the original line so a background (user messages) continues after the label.
  const tail = sliceByColumn(line, col + rendered.width, Math.max(0, width - col - rendered.width));
  return { col, rendered, text: `${prefix}\x1b[0m${rendered.text}\x1b[0m${tail}` };
}

/** Holds Block Menu state and decorates Markdown renders. One per extension load. */
export class BlockMenuController {
  /** Whether the menu is shown at all (setting on, fullscreen, internals ok). */
  active = false;
  /** Show `⋯` on every closed block, for terminals that report no pointer motion. */
  alwaysVisible = false;
  style: BlockMenuStyle = {
    open: (text) => text,
    item: (text) => text,
    muted: (text) => text,
    success: (text) => text,
  };

  private readonly layouts = new WeakMap<Markdown, RenderLayout>();
  private readonly decorated = new WeakMap<Markdown, Decorated>();
  private hover: { md: Markdown; block: number } | undefined;
  private menu: MenuState | undefined;
  private copiedTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly host: BlockMenuHost) {}

  /** True while a menu or its copied confirmation is open. */
  get menuOpen(): boolean {
    return this.menu !== undefined;
  }

  /** Close an open menu; returns whether anything changed. */
  closeMenu(): boolean {
    if (!this.menu) return false;
    this.menu = undefined;
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.copiedTimer = undefined;
    return true;
  }

  /** Stop timers and drop state; called on shutdown. */
  dispose(): void {
    this.closeMenu();
    this.hover = undefined;
    this.active = false;
  }

  /** Decorate a Markdown render; returns `lines` unchanged when there is nothing to show. */
  decorate(md: Markdown, width: number, lines: readonly string[]): readonly string[] {
    if (!this.active) return lines;
    const layout = this.layoutFor(md, width, lines);
    if (!layout || layout.blocks.length === 0) return lines;

    const labels = layout.blocks.map((_, index) => this.labelFor(md, index));
    const key = labels.join("|");
    const cached = this.decorated.get(md);
    if (cached && cached.lines === lines && cached.key === key) return cached.output;
    if (labels.every((label) => label === "")) {
      this.decorated.set(md, { lines, key, output: lines, controls: new Map() });
      return lines;
    }

    const output = [...lines];
    const controls = new Map<number, Control[]>();
    const paddingX = internals(md).paddingX ?? 0;
    layout.blocks.forEach((block, index) => {
      let label = labels[index];
      if (!label) return;
      const line = lines[block.fenceLine] ?? "";
      let placed = placeLabel(line, width, paddingX, this.renderLabel(label));
      if (!placed && label !== "open") {
        // The menu does not fit next to the fence: close it instead of leaving it open but invisible.
        this.closeMenu();
        label = "open";
        placed = placeLabel(line, width, paddingX, this.renderLabel(label));
      }
      if (!placed) return;
      const { col, rendered } = placed;
      output[block.fenceLine] = placed.text;
      controls.set(
        index,
        rendered.controls.map((control) => ({
          ...control,
          start: col + control.start,
          end: col + control.end,
        })),
      );
    });
    this.decorated.set(md, { lines, key, output, controls });
    return output;
  }

  /** Handle a mouse event routed to a Markdown component. */
  handleMouse(md: Markdown, event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (!this.active) return undefined;
    const layout = this.layouts.get(md);
    if (!layout || layout.width !== event.width) return undefined;
    const block = layout.blocks.findIndex(
      (candidate) =>
        event.y >= candidate.fenceLine && event.y < candidate.fenceLine + candidate.lineCount,
    );
    if (event.type === "move") return this.handleMove(md, block);
    if (event.button !== "left" || (event.type !== "press" && event.type !== "click")) {
      return undefined;
    }
    const control = this.controlAt(md, layout, block, event);
    if (!control) {
      if (event.type === "press" && this.closeMenu()) this.host.requestRender();
      return undefined;
    }
    if (event.type === "press") return { handled: true };
    this.activate(md, block, control.kind);
    return { handled: true, render: true };
  }

  private handleMove(md: Markdown, block: number): TuiMouseEventResult | undefined {
    if (this.alwaysVisible) return undefined;
    const next = block >= 0 ? { md, block } : undefined;
    if (next?.md === this.hover?.md && next?.block === this.hover?.block) return undefined;
    this.hover = next;
    return { handled: true, render: true };
  }

  private controlAt(
    md: Markdown,
    layout: RenderLayout,
    block: number,
    event: TuiMouseEvent,
  ): Control | undefined {
    if (block < 0 || event.y !== layout.blocks[block]?.fenceLine) return undefined;
    return this.decorated
      .get(md)
      ?.controls.get(block)
      ?.find((candidate) => event.x >= candidate.start && event.x < candidate.end);
  }

  private activate(md: Markdown, block: number, kind: Control["kind"]): void {
    if (kind === "copy") {
      void this.copy(md, block);
      return;
    }
    this.closeMenu();
    if (kind === "open") this.menu = { md, block, phase: "menu" };
  }

  /** Raw content of a block, with the model's original tabs when they can be mapped back. */
  contentOf(md: Markdown, block: number): string | undefined {
    const layout = this.layouts.get(md);
    const entry = layout?.blocks[block];
    if (!layout || !entry) return undefined;
    const state = internals(md);
    const contentWidth = Math.max(1, layout.width - (state.paddingX ?? 0) * 2);
    let original: string | undefined;
    try {
      original = state.options?.transform?.(state.text, contentWidth) ?? state.text;
    } catch {
      original = undefined;
    }
    const raw =
      original === undefined
        ? undefined
        : originalSlice(original, layout.source, entry.sourceStart, entry.raw.length);
    return raw === undefined ? entry.text : fencedContent(raw);
  }

  private async copy(md: Markdown, block: number): Promise<void> {
    const content = this.contentOf(md, block);
    if (content === undefined) {
      this.closeMenu();
      this.host.notifyError("Block Menu: code block is no longer available");
      return;
    }
    try {
      await this.host.copy(content);
    } catch (error) {
      this.closeMenu();
      this.host.requestRender();
      this.host.notifyError(
        `Failed to copy code block: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    if (this.menu?.md !== md || this.menu.block !== block) return;
    this.menu = { md, block, phase: "copied" };
    this.host.requestRender();
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => {
      this.copiedTimer = undefined;
      if (this.menu?.md === md && this.menu.block === block) {
        this.menu = undefined;
        this.host.requestRender();
      }
    }, COPIED_MS);
    this.copiedTimer.unref?.();
  }

  private layoutFor(
    md: Markdown,
    width: number,
    lines: readonly string[],
  ): RenderLayout | undefined {
    const cached = this.layouts.get(md);
    if (cached && cached.lines === lines && cached.width === width) return cached;
    const layout = computeLayout(md, width, lines);
    if (layout) this.layouts.set(md, layout);
    else this.layouts.delete(md);
    if (this.menu?.md === md && !layout?.blocks[this.menu.block]) this.closeMenu();
    return layout;
  }

  private labelFor(md: Markdown, block: number): string {
    if (this.menu?.md === md && this.menu.block === block) return this.menu.phase;
    if (this.alwaysVisible) return "open";
    return this.hover?.md === md && this.hover.block === block ? "open" : "";
  }

  private renderLabel(label: string): RenderedLabel {
    if (label === "menu") {
      const copyWidth = visibleWidth(COPY_LABEL);
      const escStart = copyWidth + 1;
      return {
        text: `${this.style.item(COPY_LABEL)} ${this.style.muted(ESC_LABEL)}`,
        width: escStart + visibleWidth(ESC_LABEL),
        controls: [
          { kind: "copy", start: 0, end: copyWidth },
          { kind: "esc", start: escStart, end: escStart + visibleWidth(ESC_LABEL) },
        ],
      };
    }
    if (label === "copied") {
      return {
        text: this.style.success(COPIED_LABEL),
        width: visibleWidth(COPIED_LABEL),
        controls: [],
      };
    }
    return {
      text: this.style.open(OPEN_LABEL),
      width: visibleWidth(OPEN_LABEL),
      controls: [{ kind: "open", start: 0, end: visibleWidth(OPEN_LABEL) }],
    };
  }
}

/** Make `controller` the one patched Markdown methods delegate to. */
export function setBlockMenuController(controller: BlockMenuController | undefined): void {
  const global = globalThis as GlobalWithController;
  if (global[CONTROLLER_KEY] && global[CONTROLLER_KEY] !== controller)
    global[CONTROLLER_KEY].dispose();
  global[CONTROLLER_KEY] = controller;
}

/** Patch Markdown once per process; later calls are no-ops. */
export function installBlockMenuPatch(): void {
  const proto = Markdown.prototype as Markdown & {
    [PATCHED_KEY]?: true;
    handleMouse?: (event: TuiMouseEvent) => TuiMouseEventResult | undefined;
  };
  if (proto[PATCHED_KEY]) return;
  const originalRender = proto.render;
  const originalHandleMouse = proto.handleMouse;
  proto.render = function render(this: Markdown, width: number) {
    const lines = originalRender.call(this, width);
    const controller = (globalThis as GlobalWithController)[CONTROLLER_KEY];
    return controller ? (controller.decorate(this, width, lines) as string[]) : lines;
  };
  proto.handleMouse = function handleMouse(this: Markdown, event: TuiMouseEvent) {
    const controller = (globalThis as GlobalWithController)[CONTROLLER_KEY];
    return controller?.handleMouse(this, event) ?? originalHandleMouse?.call(this, event);
  };
  proto[PATCHED_KEY] = true;
}

/**
 * Whether the terminal reports pointer motion in fullscreen mode. pi-tui turns on
 * only button-motion tracking under tmux, zellij, and screen.
 */
export function reportsPointerMotion(env: NodeJS.ProcessEnv = process.env): boolean {
  const term = env.TERM?.toLowerCase() ?? "";
  return !(
    env.TMUX !== undefined ||
    env.ZELLIJ !== undefined ||
    env.STY !== undefined ||
    term.startsWith("tmux") ||
    term.startsWith("screen")
  );
}
