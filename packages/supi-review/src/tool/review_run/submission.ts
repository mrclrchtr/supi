import type {
  ReviewFindingDisposition,
  ReviewReconciliationContext,
} from "../../reconciliation-types.ts";
import type { NormalizedReviewSubmission } from "../../types.ts";
import { reconcileLimitations } from "./limitations.ts";
import { deriveFollowUpVerdict, normalizeFollowUpReconciliation } from "./reconciliation.ts";
import {
  type NormalizedSubmissionFields,
  normalizeSubmissionFields,
  type ReviewSubmissionInput,
} from "./submission-fields.ts";

/** Raw follow-up submission input including predecessor reconciliation. */
export type NormalizedReviewSubmissionInput = ReviewSubmissionInput & {
  reconciliation?: readonly ReviewFindingDisposition[];
  reopened?: NormalizedReviewSubmission["reopened"];
};

/** Options for validating a follow-up submission against predecessor findings. */
export interface NormalizeReviewSubmissionOptions {
  readonly reconciliation?: ReviewReconciliationContext;
}

function freshVerdict(fields: NormalizedSubmissionFields) {
  if (fields.findingCounts.blocking > 0) return "issues";
  if (fields.criteriaCoverage.status === "incomplete" && fields.findingCounts.total > 0) {
    return "incomplete";
  }
  return fields.findingCounts.total > 0 ? "pass_with_findings" : "pass";
}

/** Derive an acceptance verdict and structured finding counts without reordering findings. */
export function normalizeReviewSubmission(
  submission: NormalizedReviewSubmissionInput,
  options: NormalizeReviewSubmissionOptions = {},
): NormalizedReviewSubmission {
  const fields = normalizeSubmissionFields(submission);
  if (options.reconciliation) {
    const { reconciliation, obligations } = normalizeFollowUpReconciliation({
      raw: submission.reconciliation,
      findings: fields.findings,
      targets: options.reconciliation.targets,
    });
    const { reopened } = reconcileLimitations(
      options.reconciliation.accepted,
      submission.reopened,
      fields.findings,
    );
    return {
      ...fields,
      ...(reopened.length ? { reopened } : {}),
      verdict: deriveFollowUpVerdict(fields.findingCounts, fields.criteriaCoverage, obligations),
      reconciliation,
      obligations,
    };
  }
  if (submission.reconciliation !== undefined && submission.reconciliation.length > 0) {
    throw new Error("Review reconciliation is only supported for Review Follow-ups.");
  }
  return { ...fields, verdict: freshVerdict(fields) };
}
