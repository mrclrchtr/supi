import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  FOOTER_INVALIDATE_EVENT,
  type FooterRenderContext,
  footerContributions,
} from "@mrclrchtr/supi-core/footer-registry";
import { BRAILLE_SPINNER_FRAMES, SPINNER_INTERVAL_MS } from "@mrclrchtr/supi-core/spinner-frames";
import type { ReviewBatchHandle } from "../background/handle.ts";
import type { ReviewBatchOwner } from "../background/owner.ts";
import { loadReviewConfig } from "../config.ts";
import type { ReviewExecutionProgressDetails } from "../tool/review_run/execution.ts";
import {
  formatReviewIndicator,
  type ReviewIndicatorState,
  type ReviewVerdictCounts,
  readReviewToolResult,
  reviewVerdictCounts,
  summarizeReviewBranch,
} from "./state.ts";

/** Footer key of the Review Indicator; the same-key Pi status is its built-in-footer fallback. */
export const REVIEW_INDICATOR_KEY = "supi-review";

/** Finished and total Review Tasks of one running Review. */
export interface ReviewRunProgress {
  finished: number;
  total: number;
}

/** One running Foreground Review shown by the Review Indicator until {@link ReviewIndicatorRun.end}. */
export interface ReviewIndicatorRun {
  /** Take the finished and total task counts from a Review progress update. */
  update(details: ReviewExecutionProgressDetails): void;
  end(): void;
}

/** The session's Review Indicator. */
export interface ReviewIndicator {
  /** Show a running Foreground Review with `total` tasks until the returned run ends. */
  startForeground(ctx: ExtensionContext, total: number): ReviewIndicatorRun;
  /** Show a Background Review while it runs, then as ready until its report is collected. */
  trackBackground(handle: ReviewBatchHandle, ctx: ExtensionContext): void;
  /** Re-render, for example after a task of a tracked Review finished. */
  refresh(): void;
  /** Record Review details that reached the session outside a tool result (`/supi-review`). */
  record(details: unknown): void;
  /** Apply the `review.footerIndicator` setting. */
  setEnabled(enabled: boolean): void;
}

/** Current Background Review owner, used to find completed Reviews awaiting collection. */
type BatchOwnerAccess = () => ReviewBatchOwner | undefined;

/** Indicator state and its publication to the footer registry and the Pi status fallback. */
class ReviewIndicatorController implements ReviewIndicator {
  readonly #pi: ExtensionAPI;
  readonly #batchOwner: BatchOwnerAccess;
  readonly #runs = new Set<() => ReviewRunProgress>();
  #latest: ReviewVerdictCounts | undefined;
  #collected = new Set<string>();
  #ready: string[] = [];
  #enabled = true;
  #statusUi: ExtensionContext["ui"] | undefined;
  #animate = false;
  #frame = 0;
  #timer: ReturnType<typeof setInterval> | undefined;
  #published: string | undefined;

  constructor(pi: ExtensionAPI, batchOwner: BatchOwnerAccess) {
    this.#pi = pi;
    this.#batchOwner = batchOwner;
  }

  /** Bind a new session: read the setting and rebuild stored results from the branch. */
  open(ctx: ExtensionContext): void {
    this.#bind(ctx);
    this.#enabled = loadReviewConfig(ctx.cwd).footerIndicator;
    this.#contribute();
    this.rebuild(ctx);
  }

  /** Rebuild stored results from the active branch, for example after tree navigation. */
  rebuild(ctx: ExtensionContext): void {
    const summary = summarizeReviewBranch(ctx.sessionManager.getBranch());
    this.#latest = summary.latest;
    this.#collected = summary.collected;
    this.refresh();
  }

  /** Record a Review tool result before Pi stores it on the branch. */
  recordToolResult(toolName: string, details: unknown): void {
    const result = readReviewToolResult(toolName, details);
    if (!result) return;
    if (result.collectedBatchId) this.#collected.add(result.collectedBatchId);
    if (result.counts) this.#latest = result.counts;
    this.refresh();
  }

  /** Drop session state and clear the footer entry. */
  close(): void {
    this.#runs.clear();
    this.#ready = [];
    this.#syncTimer();
    footerContributions.unregister(REVIEW_INDICATOR_KEY);
    try {
      this.#statusUi?.setStatus(REVIEW_INDICATOR_KEY, undefined);
    } catch {
      // The UI may already be gone.
    }
    this.#statusUi = undefined;
    this.#published = undefined;
  }

  startForeground(ctx: ExtensionContext, total: number): ReviewIndicatorRun {
    const current: ReviewRunProgress = { finished: 0, total };
    const end = this.#addRun(ctx, () => current);
    return {
      update: (details) => {
        current.finished = details.completedCount ?? current.finished;
        current.total = details.totalCount ?? current.total;
        this.refresh();
      },
      end,
    };
  }

  trackBackground(handle: ReviewBatchHandle, ctx: ExtensionContext): void {
    const end = this.#addRun(ctx, () => ({
      finished: handle.snapshot().results.length,
      total: handle.tasks.length,
    }));
    handle.result.then(end, end);
  }

  /** Show a running Review; `progress` is read on every render. Returns its end callback. */
  #addRun(ctx: ExtensionContext, progress: () => ReviewRunProgress): () => void {
    this.#bind(ctx);
    this.#runs.add(progress);
    this.refresh();
    return () => {
      if (this.#runs.delete(progress)) this.refresh();
    };
  }

  refresh(): void {
    this.#recomputeReady();
    this.#syncTimer();
    this.#publish();
  }

  record(details: unknown): void {
    const counts = reviewVerdictCounts(details);
    if (!counts) return;
    this.#latest = counts;
    this.refresh();
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.#enabled) return;
    this.#enabled = enabled;
    this.#contribute();
    this.refresh();
  }

  #state(): ReviewIndicatorState {
    if (this.#runs.size > 0) {
      let finished = 0;
      let total = 0;
      for (const progress of this.#runs) {
        const current = progress();
        finished += current.finished;
        total += current.total;
      }
      const frame = this.#animate
        ? { frame: BRAILLE_SPINNER_FRAMES[this.#frame % BRAILLE_SPINNER_FRAMES.length] }
        : {};
      return { kind: "running", reviews: this.#runs.size, finished, total, ...frame };
    }
    if (this.#ready.length > 0) return { kind: "ready", reviews: this.#ready.length };
    return this.#latest ? { kind: "latest", counts: this.#latest } : { kind: "none" };
  }

  #render = (ctx?: FooterRenderContext): string =>
    this.#enabled ? formatReviewIndicator(this.#state(), ctx) : "";

  #bind(ctx: ExtensionContext): void {
    this.#statusUi = ctx.ui;
    this.#animate = ctx.mode === "tui";
  }

  #contribute(): void {
    if (!this.#enabled) {
      footerContributions.unregister(REVIEW_INDICATOR_KEY);
      return;
    }
    footerContributions.register({
      key: REVIEW_INDICATOR_KEY,
      placement: "model-start",
      priority: 105,
      render: this.#render,
    });
  }

  /** Completed Background Reviews on the active branch whose report is not collected yet. */
  #recomputeReady(): void {
    const owner = this.#batchOwner();
    if (!owner) {
      this.#ready = [];
      return;
    }
    this.#ready = owner
      .batches()
      .filter(
        (batch) =>
          batch.mode === "background" &&
          !this.#collected.has(batch.handle.batchId) &&
          reviewVerdictCounts(batch.handle.outcome()?.details) !== undefined &&
          owner.isOnBranch(batch),
      )
      .map((batch) => batch.handle.batchId);
  }

  #syncTimer(): void {
    const spinning = this.#enabled && this.#animate && this.#runs.size > 0;
    if (spinning && !this.#timer) {
      this.#timer = setInterval(() => {
        this.#frame++;
        this.#publish();
      }, SPINNER_INTERVAL_MS);
      this.#timer.unref?.();
    } else if (!spinning && this.#timer) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }

  #publish(): void {
    const text = this.#render() || undefined;
    // Outside the TUI each setStatus call is a record sent to the client; send changes only.
    if (text === this.#published) return;
    this.#published = text;
    try {
      this.#statusUi?.setStatus(REVIEW_INDICATOR_KEY, text);
      this.#pi.events.emit(FOOTER_INVALIDATE_EVENT, {});
    } catch {
      // Pi may be shutting down while the indicator changes.
    }
  }
}

/**
 * Register the Review Indicator: one footer entry for the session branch's Reviews. It shows
 * running Reviews first, then completed Background Reviews awaiting collection, otherwise the
 * Task Verdict counts of the latest Review with a Task Verdict. It does not emit `supi:working`;
 * the session stays free during a Background Review.
 */
export function registerReviewIndicator(
  pi: ExtensionAPI,
  batchOwner: BatchOwnerAccess,
): ReviewIndicator {
  const controller = new ReviewIndicatorController(pi, batchOwner);
  pi.on("session_start", (_event, ctx) => controller.open(ctx));
  pi.on("session_tree", (_event, ctx) => controller.rebuild(ctx));
  pi.on("tool_result", (event) => controller.recordToolResult(event.toolName, event.details));
  pi.on("session_shutdown", () => controller.close());
  return controller;
}
