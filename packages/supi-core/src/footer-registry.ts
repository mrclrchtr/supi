// Shared footer contribution registry for SuPi extensions.
//
// Extensions register text chunks with a placement hint. The custom footer in
// supi-extras reads these contributions and renders them alongside the
// built-in metrics. Extensions can use Pi's status API with the same key as a
// fallback when the custom footer is not installed.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { AnimatedStatus, type AnimatedStatusTarget } from "./animated-status.ts";
import { createRegistry } from "./registry-utils.ts";

/** Event emitted when a dynamic footer contribution needs a new render. */
export const FOOTER_INVALIDATE_EVENT = "supi:footer:invalidate";

/**
 * Where the contribution should appear in the footer.
 *
 * - `path-end`: right side of the workspace line (path and Git), for workspace state
 * - `stats`: inside the cache section of the session line
 * - `stats-end`: own sections after context usage on the session line
 * - `model-start`: right side of the session line, before the model name
 * - `status`: extension status line below the footer
 */
export type FooterPlacement = "path-end" | "stats" | "stats-end" | "model-start" | "status";

/** Icon set selected by the footer `icons` setting. */
export type FooterGlyphMode = "nerd" | "unicode" | "ascii";

/**
 * Theme color names accepted by {@link FooterRenderContext.style}.
 * Matches the Pi `ThemeColor` names SuPi contributions use.
 */
export type FooterColor = "accent" | "dim" | "muted" | "text" | "success" | "warning" | "error";

/** Render inputs supplied by the custom footer. */
export interface FooterRenderContext {
  /** Apply a theme color. */
  style: (color: FooterColor, text: string) => string;
  /** Resolved icon mode; contributions choose matching glyphs. */
  glyphMode: FooterGlyphMode;
}

/** A single footer contribution registered by an extension. */
export interface FooterContribution {
  /**
   * Unique key for this contribution. Re-registering with the same key replaces it.
   * A same-key Pi status is treated as this contribution's built-in-footer fallback.
   */
  key: string;
  /** Which footer area this belongs to. */
  placement: FooterPlacement;
  /**
   * Sort order within the placement (lower values render further left). Default: 100.
   * Priority 0 is reserved for the turn cache-hit part so it stays adjacent to CH.
   */
  priority?: number;
  /**
   * Return the text for this contribution; empty hides it. Called on every render.
   * Callers without a footer context (for example tests) may omit `ctx`.
   */
  render: (ctx?: FooterRenderContext) => string;
}

const registry = createRegistry<FooterContribution>("footer-contributions");

function sortByPriority(a: FooterContribution, b: FooterContribution): number {
  return (a.priority ?? 100) - (b.priority ?? 100);
}

export const footerContributions = {
  /** Register or replace a footer contribution. */
  register(contribution: FooterContribution): void {
    registry.register(contribution.key, contribution);
  },

  /** Remove a contribution (e.g. on session_shutdown or when disabled). */
  unregister(key: string): void {
    registry.unregister(key);
  },

  /**
   * Remove a contribution only while it is still the registered one, so an instance does not
   * remove a same-key contribution that another session's instance registered later.
   */
  unregisterIfCurrent(contribution: FooterContribution): void {
    if (registry.get(contribution.key) === contribution) registry.unregister(contribution.key);
  },

  /** Get contributions for a specific placement, sorted by priority. */
  getByPlacement(placement: FooterPlacement): FooterContribution[] {
    return registry
      .getAll()
      .filter((c) => c.placement === placement)
      .sort(sortByPriority);
  },

  /** Get every registered contribution regardless of placement. */
  getAll(): FooterContribution[] {
    return registry.getAll();
  },

  /** Remove all contributions (primarily for tests). */
  clear(): void {
    registry.clear();
  },
};

/** The UI and run mode a {@link FooterStatus} publishes its status fallback to. */
export interface FooterStatusTarget extends AnimatedStatusTarget {
  /** `theme` colors the status fallback in the TUI; without it the fallback stays plain. */
  ui: AnimatedStatusTarget["ui"] & Partial<Pick<ExtensionContext["ui"], "theme">>;
}

/** Options for {@link createFooterStatus}. */
export interface FooterStatusOptions {
  /** Emits {@link FOOTER_INVALIDATE_EVENT} when the entry changes. */
  pi: Pick<ExtensionAPI, "events">;
  /** Footer contribution key; also the key of the same-key Pi status fallback. */
  key: string;
  placement: FooterPlacement;
  /** See {@link FooterContribution.priority}. */
  priority?: number;
  /**
   * Return the entry text; empty hides it. `frame` is the current spinner frame and is set
   * only while the entry animates in the TUI.
   *
   * For the Pi status fallback, `ctx` colors with the session theme in the TUI and is absent
   * in other modes, so clients such as RPC receive plain text without ANSI escapes.
   */
  render: (frame: string | undefined, ctx?: FooterRenderContext) => string;
}

/** A footer entry with a Pi status fallback and an optional TUI-only spinner. */
export interface FooterStatus {
  /**
   * Register the footer contribution and publish the status to this UI and mode from now on.
   * Sends nothing itself: call {@link refresh} or {@link setAnimating} afterwards, in either order.
   */
  bind(target: FooterStatusTarget): void;
  /** Re-render; the status and the invalidate event are sent only when the text changed. */
  refresh(): void;
  /** Start or stop the spinner frame, then refresh. The frame advances only in the TUI. */
  setAnimating(animating: boolean): void;
  /** Stop the spinner, remove the contribution, and clear a shown status once. Repeatable. */
  dispose(): void;
}

/**
 * Create a footer entry that owns its contribution, the same-key Pi status fallback,
 * the TUI-only spinner timer, change-only publishing, and cleanup.
 *
 * Outside the TUI each `setStatus` call is a record sent to the client, so the status is sent
 * once per distinct text and the frame does not advance there.
 *
 * Usage:
 * ```ts
 * const status = createFooterStatus({
 *   pi, key: "my-ext", placement: "model-start",
 *   render: (frame) => (busy ? (frame ?? "…") : ""),
 * });
 * pi.on("session_start", (_event, ctx) => {
 *   status.bind(ctx);
 *   status.refresh();
 * });
 * pi.on("session_shutdown", () => status.dispose());
 * ```
 */
export function createFooterStatus(options: FooterStatusOptions): FooterStatus {
  const { pi, key, placement, priority, render } = options;
  const invalidate = () => pi.events.emit(FOOTER_INVALIDATE_EVENT, {});
  let fallbackContext: FooterRenderContext | undefined;
  const status = new AnimatedStatus({
    key,
    render: (frame) => render(frame, fallbackContext),
    onChange: invalidate,
  });
  const contribution: FooterContribution = {
    key,
    placement,
    priority,
    render: (ctx) => render(status.frame, ctx),
  };
  return {
    bind(target) {
      // Print and JSON runs, such as Agent Run children, render no footer. The contribution
      // registry is process-wide, so registering there would replace the entry of an
      // interactive session in the same process.
      if (target.mode !== "print" && target.mode !== "json") {
        footerContributions.register(contribution);
      }
      fallbackContext = themedFallbackContext(target);
      status.bind(target);
    },
    refresh: () => status.refresh(),
    setAnimating: (animating) => status.setAnimating(animating),
    dispose() {
      // Unregister first, so the invalidate sent by clearing renders the footer without it.
      footerContributions.unregisterIfCurrent(contribution);
      status.clear();
    },
  };
}

/** Theme the status fallback only in the TUI; other clients receive plain text. */
function themedFallbackContext(target: FooterStatusTarget): FooterRenderContext | undefined {
  const theme = target.ui.theme;
  if (target.mode !== "tui" || !theme) return undefined;
  return { style: (color, text) => theme.fg(color, text), glyphMode: "unicode" };
}
