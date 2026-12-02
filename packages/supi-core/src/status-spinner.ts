/**
 * Lightweight status-bar spinner for SuPi extensions.
 *
 * In the TUI it animates a braille spinner on `ctx.ui.setStatus`. In every other
 * mode it sets the status once and re-sends it only when the message changes.
 *
 * @module
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { AnimatedStatus } from "./animated-status.ts";
import { BRAILLE_SPINNER_FRAMES } from "./spinner-frames.ts";

/**
 * Manages a status-bar spinner that animates only in the TUI.
 *
 * Outside the TUI (`rpc`, `json`, `print`), each `setStatus` call is a record sent to
 * the client: in RPC an 80 ms animation would stream about twelve records per second.
 * There the spinner shows the message without a frame icon, sends it once per
 * distinct message, and clears it once on {@link StatusSpinner.stop}.
 *
 * Usage:
 * ```ts
 * const spinner = new StatusSpinner(ctx, "my-package");
 * spinner.start("generating…");
 * spinner.update("generating… (1 of 2)");
 * // later
 * spinner.stop();
 * ```
 */
export class StatusSpinner {
  readonly #status: AnimatedStatus;
  readonly #ctx: ExtensionContext;
  #message = "";

  constructor(
    ctx: ExtensionContext,
    source: string,
    frames: readonly string[] = BRAILLE_SPINNER_FRAMES,
  ) {
    this.#ctx = ctx;
    this.#status = new AnimatedStatus({
      key: source,
      frames,
      render: (frame) => (frame ? `${frame} ${this.#message}` : this.#message),
    });
  }

  /** Start the spinner with the given message. Overwrites the message of an active spinner. */
  start(message: string): void {
    this.#message = message;
    // Mark it animating before binding, so binding sends the first frame in one status call.
    this.#status.setAnimating(true);
    this.#status.bind(this.#ctx);
  }

  /**
   * Update the display message without resetting the spinner. Sent at once when it differs
   * from the shown message; ignored after {@link StatusSpinner.stop}.
   */
  update(message: string): void {
    this.#message = message;
    this.#status.refresh();
  }

  /** Stop the spinner and clear the status. */
  stop(): void {
    this.#status.clear();
  }
}
