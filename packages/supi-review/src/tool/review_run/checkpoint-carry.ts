import { carriesOnEscalation } from "../../assessment.ts";
import type { ReviewObligation } from "../../reconciliation-types.ts";
import type { ReviewTaskResult } from "../../types.ts";
import type { ReviewCheckpoint, ReviewCheckpointResult } from "./checkpoint-types.ts";
import type { VerificationSubmission } from "./verification-submission.ts";

/** Reviewer escalation is a binding decision, unlike an unavailable pre-dispatch delta. */
export function requiresFullReview(
  result: ReviewCheckpointResult | Extract<ReviewTaskResult, { status: "completed" }>,
): boolean {
  return result.assessment === "verification" && result.outcome === "full_review_required";
}

/** Reject before dispatch, including when a caller enters the workflow below tool selection. */
export function assertVerificationAllowed(predecessor: ReviewCheckpoint): void {
  if (predecessor.assignment.task.mode !== "change") {
    throw new Error("Fix Verification applies only to change-mode conversations.");
  }
  if (requiresFullReview(predecessor.result)) {
    throw new Error("A full review is required before another verification.");
  }
}

/**
 * A reviewer who cannot bound impact cannot discharge prior work. An open link already
 * supplies a current target; authorization remains binding independently of coverage.
 * Keep the submitted explanations separate from the obligations of the next full review.
 */
function escalationObligations(
  result: VerificationSubmission,
  predecessor: ReviewCheckpoint,
): ReviewObligation[] {
  const prior = new Map(predecessor.result.obligations.map((item) => [item.reference, item]));
  const obligations: ReviewObligation[] = [];
  for (const entry of result.reconciliation) {
    if (!carriesOnEscalation(entry)) continue;
    const { reference, finding } = entry;
    obligations.push(
      prior.get(reference) ?? {
        reference,
        finding,
        explanation:
          entry.disposition === "unverified"
            ? entry.explanation
            : "Verification required escalation. Reassess this finding in full.",
      },
    );
  }
  return obligations;
}

/** Project only durable facts; use the same projection to check binding state on restore. */
export function verificationCheckpointResult(
  result: VerificationSubmission,
  findingReferences: readonly string[],
  nextFindingNumber: number,
  predecessor: ReviewCheckpoint | undefined,
): ReviewCheckpointResult {
  if (!predecessor) throw new Error("Verification requires a preceding Review checkpoint.");
  return structuredClone({
    assessment: result.assessment,
    outcome: result.outcome,
    coverage: result.coverage,
    summary: result.summary,
    findings: result.findings,
    criteriaCoverage: result.criteriaCoverage,
    findingReferences: [...findingReferences],
    nextFindingNumber,
    reconciliation: result.reconciliation,
    obligations:
      result.outcome === "full_review_required"
        ? escalationObligations(result, predecessor)
        : result.obligations,
    accepted: result.accepted,
    reopened: result.reopened,
  });
}
