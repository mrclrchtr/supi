import type { ReviewFindingReconciliation } from "./reconciliation-types.ts";
import type { ReviewFinding, TaskVerdict } from "./types.ts";

/** Coverage of the verification only, never of the entire original assignment. */
type VerificationCoverage = { readonly checked: string; readonly excluded: string } & (
  | { readonly status: "complete" }
  | { readonly status: "incomplete" | "unbounded"; readonly reason: string }
);

/** Historical decision retained separately from current issues and verified fixes. */
export type AcceptedLimitation = Pick<
  ReviewFindingReconciliation,
  "reference" | "finding" | "explanation"
> & {
  readonly disposition: "accepted";
  readonly authorization: string;
};

type VerificationFacts = {
  readonly coverage: VerificationCoverage;
  readonly findings: readonly ReviewFinding[];
  readonly reconciliation: readonly (ReviewFindingReconciliation | AcceptedLimitation)[];
};

type VerificationResult = VerificationFacts & {
  readonly assessment: "verification";
  readonly outcome: "verified" | "issues" | "incomplete" | "full_review_required";
  readonly verdict?: never;
};

/** A completed assessment decision. Execution failures belong to the separate task lifecycle. */
export type AssessmentResult =
  | { readonly assessment: "full"; readonly verdict: TaskVerdict; readonly outcome?: never }
  | VerificationResult;

/** Derive from validated current evidence, not caller dispositions or historical severity. */
export function assessVerification({
  coverage,
  findings,
  reconciliation,
}: VerificationFacts): VerificationResult {
  const facts = { assessment: "verification", coverage, findings, reconciliation } as const;
  if (coverage.status === "unbounded") return { ...facts, outcome: "full_review_required" };
  if (findings.some((finding) => finding.blocksAcceptance)) return { ...facts, outcome: "issues" };
  if (
    coverage.status === "incomplete" ||
    reconciliation.some((entry) => entry.disposition === "unverified")
  ) {
    return { ...facts, outcome: "incomplete" };
  }
  return { ...facts, outcome: "verified" };
}
