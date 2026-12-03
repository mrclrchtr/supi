/**
 * Shared engine for a Pi status entry that can animate a spinner frame.
 *
 * Internal to supi-core: {@link StatusSpinner} and `createFooterStatus` build on it.
 *
 * @module
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { BRAILLE_SPINNER_FRAMES, SPINNER_INTERVAL_MS } from "./spinner-frames.ts";

/** The UI and run mode an animated status publishes to. */
export interface AnimatedStatusTarget {
  ui: Pick<ExtensionContext["ui"], "setStatus">;
  /** Run mode; frames animate only in `"tui"`. A missing mode counts as non-TUI. */
  mode?: ExtensionContext["mode"];
}

/** Options for {@link AnimatedStatus}. */
export interface AnimatedStatusOptions {
  /** Pi status key. */
  key: string;
  /**
   * Return the status text; empty clears the status. `frame` is set only while the
   * status animates in the TUI.
   */
  render: (frame: string | undefined) => string;
  /** Spinner frames. Default: {@link BRAILLE_SPINNER_FRAMES}. */
  frames?: readonly string[];
  /** Called after each status change that was sent. */
  onChange?: () => void;
}

/**
 * A Pi status entry with an optional TUI-only spinner frame.
 *
 * Outside the TUI (`rpc`, `json`, `print`), each `setStatus` call is a record sent to the
 * client: an 80 ms animation would stream about twelve records per second. So frames
 * advance only in the TUI, and every mode sends the status only when its text changes.
 */
export class AnimatedStatus {
  readonly #options: AnimatedStatusOptions;
  readonly #frames: readonly string[];
  #target: AnimatedStatusTarget | undefined;
  #animating = false;
  #frameIndex = 0;
  #timer: ReturnType<typeof setInterval> | undefined;
  /** Last text sent; `undefined` when no status is shown. */
  #sent: string | undefined;

  constructor(options: AnimatedStatusOptions) {
    this.#options = options;
    this.#frames = options.frames ?? BRAILLE_SPINNER_FRAMES;
  }

  /** The current spinner frame; `undefined` unless the status animates in the TUI. */
  get frame(): string | undefined {
    if (!this.#animating || this.#target?.mode !== "tui") return undefined;
    return this.#frames[this.#frameIndex % this.#frames.length];
  }

  /**
   * Publish to this UI and mode from now on. Moving to another UI clears the old one.
   *
   * Binding does not send the status itself; the next {@link refresh} or
   * {@link setAnimating} does. So `bind` and `setAnimating` can be called in either order
   * and send the same statuses.
   */
  bind(target: AnimatedStatusTarget): void {
    if (this.#target?.ui !== target.ui && this.#sent !== undefined) this.#send(undefined);
    this.#target = target;
    this.#syncTimer();
  }

  /** Render and send the status if its text changed. Does nothing while unbound. */
  refresh(): void {
    if (!this.#target) return;
    const text = this.#options.render(this.frame) || undefined;
    if (text !== this.#sent) this.#send(text);
  }

  /**
   * Start or stop the spinner, then refresh. Starting resets the frame; the frame timer
   * runs only in the TUI.
   */
  setAnimating(animating: boolean): void {
    if (animating !== this.#animating) {
      this.#animating = animating;
      this.#frameIndex = 0;
      this.#syncTimer();
    }
    this.refresh();
  }

  /** Stop the spinner, clear a shown status once, and unbind. */
  clear(): void {
    this.#animating = false;
    this.#syncTimer();
    if (this.#sent !== undefined) this.#send(undefined);
    this.#target = undefined;
  }

  #send(text: string | undefined): void {
    this.#sent = text;
    try {
      this.#target?.ui.setStatus(this.#options.key, text);
      this.#options.onChange?.();
    } catch {
      // Pi may be shutting down, or the UI may already be gone.
    }
  }

  #syncTimer(): void {
    const spinning = this.#animating && this.#target?.mode === "tui";
    if (spinning && !this.#timer) {
      this.#timer = setInterval(() => {
        this.#frameIndex = (this.#frameIndex + 1) % this.#frames.length;
        this.refresh();
      }, SPINNER_INTERVAL_MS);
      this.#timer.unref?.();
    } else if (!spinning && this.#timer) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }
}
