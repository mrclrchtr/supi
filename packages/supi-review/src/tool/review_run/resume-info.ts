import { sanitizeReviewFailureText } from "../../failure-text.ts";
import { clampReviewThinkingLevel, REVIEWER_DEFAULT_THINKING_LEVEL } from "../../thinking.ts";
import type { ReviewBatchDetails } from "../../types.ts";
import type { RunReviewInput } from "./workflow.ts";

/** Describe the new attempt, not the slot's current model or the previous deadline. */
export function resumeInfo(request: RunReviewInput): Pick<ReviewBatchDetails, "resumeInfo"> {
  const resume = request.continuation?.resume;
  if (!resume) return {};
  const { reviewerModel, reviewerThinkingLevel, secondOpinion } = request;
  return {
    resumeInfo: {
      model: reviewerModel.canonicalId,
      thinkingLevel: clampReviewThinkingLevel(
        reviewerModel.model,
        reviewerThinkingLevel ?? REVIEWER_DEFAULT_THINKING_LEVEL,
      ),
      originalExecutionId: resume.originalExecutionId,
      slot: secondOpinion?.slot,
      timeoutMs: secondOpinion?.timeoutMs,
      primaryExecutionId: secondOpinion?.primaryExecutionId,
    },
  };
}

/** Keep ancestry out of compact TUI rows and private resume handles out of every summary. */
export function resumeLines(info: ReviewBatchDetails["resumeInfo"], expanded = true): string[] {
  if (!info || typeof info.model !== "string") return [];
  const label = info.slot ? `Resume · slot ${info.slot}` : "Resume";
  const budget = info.timeoutMs ? ` · budget: ${info.timeoutMs / 1000} s` : "";
  const summary = `${label} · ${info.model} · thinking: ${info.thinkingLevel}${budget}`;
  const lines = [sanitizeReviewFailureText(summary).replace(/\s+/g, " ")];
  if (expanded) {
    for (const [kind, id] of [
      ["Original", info.originalExecutionId],
      ["Primary", info.primaryExecutionId],
    ]) {
      if (typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
        lines.push(`${kind} Review ID: ${id}`);
    }
  }
  return lines;
}
