import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { FooterColor, FooterRenderContext } from "@mrclrchtr/supi-core/footer-registry";
import { isReviewBatchResultDetails, reviewBatchToolResult } from "../review-session-entry.ts";
import { AGENT_RESULT_TOOL_NAME, REVIEW_RUN_TOOL_NAME } from "../tool/names.ts";
import type { ReviewTaskResult, TaskVerdict } from "../types.ts";

type VerificationOutcome = Extract<ReviewTaskResult, { assessment: "verification" }>["outcome"];

/** Verification outcomes never contribute to the full Review's Task Verdict counts. */
export type ReviewAssessmentCounts = Partial<Record<TaskVerdict, number>> & {
  partial?: Partial<Record<VerificationOutcome, number>>;
};

/** What the Review Indicator shows, in display precedence. */
export type ReviewIndicatorState =
  | { kind: "running"; reviews: number; finished: number; total: number; frame?: string }
  | { kind: "ready"; reviews: number }
  | { kind: "latest"; counts: ReviewAssessmentCounts }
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

/** Count completed assessments, including legacy full Reviews without a discriminant. */
export function reviewAssessmentCounts(details: unknown): ReviewAssessmentCounts | undefined {
  if (!isReviewBatchResultDetails(details)) return undefined;
  const counts: ReviewAssessmentCounts = {};
  let any = false;
  for (const result of details.results as readonly ReviewTaskResult[]) {
    if (result.status !== "completed") continue;
    if (result.assessment === "verification") {
      counts.partial ??= {};
      counts.partial[result.outcome] = (counts.partial[result.outcome] ?? 0) + 1;
    } else {
      counts[result.verdict] = (counts[result.verdict] ?? 0) + 1;
    }
    any = true;
  }
  return any ? counts : undefined;
}

/** Review results of the active branch that the Review Indicator reads. */
export interface ReviewBranchSummary {
  /** Latest Review with a newly delivered assessment. */
  latest?: ReviewAssessmentCounts;
  /** Background Reviews whose complete report was collected. */
  collected: Set<string>;
}

/** Only a complete collection clears a Background Review's ready status. */
export interface StoredReviewResult {
  counts?: ReviewAssessmentCounts;
  collectedBatchId?: string;
}

/**
 * A newly delivered assessment advances the indicator to the whole batch snapshot, including
 * tasks already shown in a partial collection. Replays must not replace a later follow-up.
 */
export function readReviewToolResult(
  toolName: string,
  details: unknown,
): StoredReviewResult | undefined {
  if (!isReviewBatchResultDetails(details)) return undefined;
  if (toolName === REVIEW_RUN_TOOL_NAME) return { counts: reviewAssessmentCounts(details) };
  if (toolName !== AGENT_RESULT_TOOL_NAME) return undefined;
  const { complete, batchId } = details;
  if (typeof batchId !== "string") return undefined;
  const delivery = "delivery" in details ? details.delivery : undefined;
  const collectedBatchId = complete === true ? batchId : undefined;
  if ("secondOpinion" in details && details.secondOpinion === true) return { collectedBatchId };
  if (!Array.isArray(delivery)) {
    // Historical collections only reported assessments at completion.
    if (!collectedBatchId) return undefined;
  } else {
    const fresh = new Set(
      delivery.filter((item) => item?.status === "new").map((item) => item.taskId),
    );
    const results = details.results as readonly ReviewTaskResult[];
    if (!results.some((result) => result.status === "completed" && fresh.has(result.taskId))) {
      return { collectedBatchId };
    }
  }
  return { counts: reviewAssessmentCounts(details), collectedBatchId };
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
  const result = reviewBatchToolResult(entry);
  if (!result) return undefined;
  return readReviewToolResult(result.toolName, result.details);
}

function assessmentParts(counts: ReviewAssessmentCounts, { style }: FooterRenderContext) {
  const parts = [style("dim", "review")];
  const { partial } = counts;
  if (!partial) return parts;
  parts.push(style("warning", "partial"));
  if (partial.full_review_required) {
    parts.push(style("error", `full review required: ${partial.full_review_required}`));
  }
  if (partial.issues) parts.push(style("error", `issues: ${partial.issues}`));
  if (partial.incomplete) parts.push(style("warning", `incomplete: ${partial.incomplete}`));
  if (partial.verified) parts.push(style("accent", `verified: ${partial.verified}`));
  if (VERDICT_PARTS.some(({ verdict }) => counts[verdict])) parts.push(style("dim", "full"));
  return parts;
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
      const parts = assessmentParts(state.counts, ctx);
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
