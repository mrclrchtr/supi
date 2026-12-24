import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import type { ReviewFeedbackOutcome } from "../../feedback/assessments.ts";
import { findingLabel, referenceList } from "../../feedback/records.ts";
import type { ReviewFeedbackOutput } from "./structured.ts";

/** Durable UI/state details of one review_feedback result. */
export type ReviewFeedbackDetails = ReviewFeedbackOutput & { kind: "review-feedback" };

function rejectionList(outcome: ReviewFeedbackOutcome): string {
  return outcome.rejected
    .map((rejection) => `${findingLabel(rejection)} (${rejection.field}: ${rejection.reason})`)
    .join(", ");
}

function unavailableMessage(outcome: ReviewFeedbackOutcome): string {
  switch (outcome.unavailableReason) {
    case "report-incomplete":
      return `Review feedback was not recorded: the report for ${outcome.executionId} is only a partial collection, not a complete Review report. Feedback requires a complete report; collect it only if it is still available.`;
    case "ownership-changed":
      return "Review feedback was not recorded: the owning session or branch changed.";
    case "persistence-failed":
      return "Review feedback was not recorded because session storage is unavailable.";
    case "feedback-disabled":
      return "Review feedback was not recorded: Review feedback is disabled because the Review pilot or Agent tools setting is off.";
    default:
      return `Review feedback was not recorded: no complete Review report for ${outcome.executionId} is available on this session branch.`;
  }
}

function recordedText(outcome: ReviewFeedbackOutcome): string {
  const recordedRefs = referenceList(outcome.recorded);
  const lines = [
    `Recorded ${outcome.recorded.length} Finding Assessment${outcome.recorded.length === 1 ? "" : "s"} for Review ${outcome.executionId}${recordedRefs ? `: ${recordedRefs}` : ""}.`,
  ];
  if (outcome.rejected.length > 0) {
    lines.push(`Rejected ${outcome.rejected.length}: ${rejectionList(outcome)}.`);
  }
  if (outcome.rejected.some((item) => item.reason === "pending"))
    lines.push(
      "Assess now without duplicateOf. After the other report is collected with agent_result, resubmit the link if confirmed.",
    );
  if (outcome.missing.length > 0) {
    lines.push(`Missing assessments: ${referenceList(outcome.missing)}.`);
  }
  return lines.join("\n");
}

/** Assemble the model-facing result of one review_feedback submission. */
export function buildReviewFeedbackResult(
  outcome: ReviewFeedbackOutcome,
): AgentToolResult<ReviewFeedbackDetails> {
  const output: ReviewFeedbackOutput = {
    executionId: outcome.executionId,
    outcome: outcome.outcome,
    recorded: outcome.recorded.map((assessment) => ({
      taskId: assessment.taskId,
      findingPosition: assessment.findingPosition,
      correctness: assessment.correctness,
      relevance: assessment.relevance,
      ...(assessment.duplicateOf ? { duplicateOf: { ...assessment.duplicateOf } } : {}),
    })),
    rejected: outcome.rejected.map((rejection) => ({ ...rejection })),
    missing: outcome.missing.map((reference) => ({ ...reference })),
    ...(outcome.unavailableReason ? { unavailableReason: outcome.unavailableReason } : {}),
  };
  const isUnavailable = outcome.outcome === "unavailable";
  const text = isUnavailable ? unavailableMessage(outcome) : recordedText(outcome);
  const result: AgentToolResult<ReviewFeedbackDetails> = {
    content: [{ type: "text", text }],
    structuredContent: output,
    details: { kind: "review-feedback", ...output },
  };
  return outcome.outcome === "recorded" ? result : { ...result, isError: true };
}
