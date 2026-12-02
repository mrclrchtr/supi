import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createFooterStatus, type FooterStatus } from "@mrclrchtr/supi-core/footer-registry";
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
  readonly #batchOwner: BatchOwnerAccess;
  readonly #runs = new Set<() => ReviewRunProgress>();
  #latest: ReviewVerdictCounts | undefined;
  #collected = new Set<string>();
  #ready: string[] = [];
  #enabled = true;
  readonly #footer: FooterStatus;

  constructor(pi: ExtensionAPI, batchOwner: BatchOwnerAccess) {
    this.#batchOwner = batchOwner;
    this.#footer = createFooterStatus({
      pi,
      key: REVIEW_INDICATOR_KEY,
      placement: "model-start",
      priority: 105,
      render: (frame, ctx) => (this.#enabled ? formatReviewIndicator(this.#state(frame), ctx) : ""),
    });
  }

  /** Bind a new session: read the setting and rebuild stored results from the branch. */
  open(ctx: ExtensionContext): void {
    this.#enabled = loadReviewConfig(ctx.cwd).footerIndicator;
    this.rebuild(ctx);
    this.#footer.bind(ctx);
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
    this.#footer.dispose();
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
    this.#runs.add(progress);
    // Mark it animating before binding, so binding sends the first frame in one status call.
    this.#footer.setAnimating(this.#enabled);
    this.#footer.bind(ctx);
    this.refresh();
    return () => {
      if (this.#runs.delete(progress)) this.refresh();
    };
  }

  refresh(): void {
    this.#recomputeReady();
    this.#footer.setAnimating(this.#enabled && this.#runs.size > 0);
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
    this.refresh();
  }

  #state(frame: string | undefined): ReviewIndicatorState {
    if (this.#runs.size > 0) {
      let finished = 0;
      let total = 0;
      for (const progress of this.#runs) {
        const current = progress();
        finished += current.finished;
        total += current.total;
      }
      return {
        kind: "running",
        reviews: this.#runs.size,
        finished,
        total,
        ...(frame ? { frame } : {}),
      };
    }
    if (this.#ready.length > 0) return { kind: "ready", reviews: this.#ready.length };
    return this.#latest ? { kind: "latest", counts: this.#latest } : { kind: "none" };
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
