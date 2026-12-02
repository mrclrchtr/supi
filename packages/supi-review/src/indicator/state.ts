import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { FooterColor, FooterRenderContext } from "@mrclrchtr/supi-core/footer-registry";
import type { ReviewTaskResult, TaskVerdict } from "../types.ts";

/** Task Verdict counts of one Review; only verdicts that occurred are present. */
export type ReviewVerdictCounts = Partial<Record<TaskVerdict, number>>;

/** What the Review Indicator shows, in display precedence. */
export type ReviewIndicatorState =
  | { kind: "running"; reviews: number; finished: number; total: number; frame?: string }
  | { kind: "ready"; reviews: number }
  | { kind: "latest"; counts: ReviewVerdictCounts }
  | { kind: "none" };

/** Display order, colors, and glyphs of the counted Task Verdicts. */
const VERDICT_PARTS: ReadonlyArray<{
  verdict: TaskVerdict;
  color: FooterColor;
  unicode: string;
  ascii: string;
}> = [
  { verdict: "issues", color: "error", unicode: "✗", ascii: "x" },
  { verdict: "incomplete", color: "warning", unicode: "?", ascii: "?" },
  { verdict: "pass_with_findings", color: "warning", unicode: "⚠", ascii: "!" },
  { verdict: "pass", color: "success", unicode: "✓", ascii: "ok" },
];

const PLAIN: FooterRenderContext = { style: (_color, text) => text, glyphMode: "unicode" };

/**
 * Count the Task Verdicts of completed tasks in Review details. Returns `undefined` when the value
 * is not Review details or no task produced a Task Verdict.
 */
export function reviewVerdictCounts(details: unknown): ReviewVerdictCounts | undefined {
  if (!isReviewBatchDetails(details)) return undefined;
  const counts: ReviewVerdictCounts = {};
  let any = false;
  for (const result of details.results) {
    if (result.status !== "completed") continue;
    counts[result.verdict] = (counts[result.verdict] ?? 0) + 1;
    any = true;
  }
  return any ? counts : undefined;
}

/** Review details shape shared by review_run, agent_result, and `/supi-review` results. */
function isReviewBatchDetails(
  details: unknown,
): details is { kind: "review-batch"; results: ReviewTaskResult[] } {
  return (
    typeof details === "object" &&
    details !== null &&
    (details as { kind?: unknown }).kind === "review-batch" &&
    Array.isArray((details as { results?: unknown }).results)
  );
}

/** Review results of the active branch that the Review Indicator reads. */
export interface ReviewBranchSummary {
  /** Verdict counts of the latest Review with at least one Task Verdict. */
  latest?: ReviewVerdictCounts;
  /** Background Reviews whose complete report was collected. */
  collected: Set<string>;
}

/** A stored Review result: its verdict counts and, for a complete collection, its batch ID. */
export interface StoredReviewResult {
  counts?: ReviewVerdictCounts;
  collectedBatchId?: string;
}

/**
 * Read one tool result as a Review result: a Foreground `review_run` report or a complete
 * `agent_result` collection of a Background Review. Other results return `undefined`.
 */
export function readReviewToolResult(
  toolName: string,
  details: unknown,
): StoredReviewResult | undefined {
  if (!isReviewBatchDetails(details)) return undefined;
  if (toolName === "review_run") return { counts: reviewVerdictCounts(details) };
  if (toolName !== "agent_result") return undefined;
  const { complete, batchId } = details as { complete?: unknown; batchId?: unknown };
  if (complete !== true || typeof batchId !== "string") return undefined;
  return { counts: reviewVerdictCounts(details), collectedBatchId: batchId };
}

/** Rebuild the Review Indicator's stored results from the active session branch. */
export function summarizeReviewBranch(branch: readonly SessionEntry[]): ReviewBranchSummary {
  const summary: ReviewBranchSummary = { collected: new Set() };
  for (const entry of branch) {
    const result = readEntry(entry);
    if (!result) continue;
    if (result.collectedBatchId) summary.collected.add(result.collectedBatchId);
    if (result.counts) summary.latest = result.counts;
  }
  return summary;
}

function readEntry(entry: SessionEntry): StoredReviewResult | undefined {
  if (entry.type === "custom_message") {
    return entry.customType === "supi-review"
      ? { counts: reviewVerdictCounts(entry.details) }
      : undefined;
  }
  if (entry.type !== "message" || entry.message.role !== "toolResult") return undefined;
  return readReviewToolResult(entry.message.toolName, entry.message.details);
}

/**
 * Format the Review Indicator, for example `⠋ review 1/3`, `review ready`, or `review ✗1 ✓2`.
 * Verdict counts stay separate; the indicator never derives one combined judgment.
 */
export function formatReviewIndicator(
  state: ReviewIndicatorState,
  ctx: FooterRenderContext = PLAIN,
): string {
  const { style } = ctx;
  switch (state.kind) {
    case "none":
      return "";
    case "running": {
      const subject = state.reviews === 1 ? "review" : `${state.reviews} reviews`;
      const text = `${subject} ${state.finished}/${state.total}`;
      return style("accent", state.frame ? `${state.frame} ${text}` : text);
    }
    case "ready":
      return style(
        "accent",
        state.reviews === 1 ? "review ready" : `${state.reviews} reviews ready`,
      );
    case "latest": {
      const parts = [style("dim", "review")];
      for (const part of VERDICT_PARTS) {
        const count = state.counts[part.verdict];
        if (!count) continue;
        const glyph = ctx.glyphMode === "ascii" ? part.ascii : part.unicode;
        parts.push(style(part.color, `${glyph}${count}`));
      }
      return parts.join(" ");
    }
  }
}
