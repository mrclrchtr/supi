import type { ReviewFindingReconciliation } from "./reconciliation-types.ts";
import type { CriteriaCoverage, ReviewFinding, TaskVerdict } from "./types.ts";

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
  readonly criteriaCoverage: CriteriaCoverage;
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

/** Unbounded impact leaves even locally resolved findings due for full reassessment.
 * Open links already have a current finding; accepted limitations remain authorized. */
export function carriesOnEscalation(
  entry: ReviewFindingReconciliation | AcceptedLimitation,
): boolean {
  return entry.disposition !== "open" && entry.disposition !== "accepted";
}

/** Derive from validated current evidence, not caller dispositions or historical severity. */
export function assessVerification({
  criteriaCoverage,
  coverage,
  findings,
  reconciliation,
  replay,
}: VerificationFacts & { readonly replay?: boolean }): VerificationResult {
  const facts = {
    assessment: "verification",
    criteriaCoverage,
    coverage,
    findings,
    reconciliation,
  } as const;
  const incomplete =
    criteriaCoverage.status === "incomplete" ||
    coverage.status === "incomplete" ||
    reconciliation.some((entry) => entry.disposition === "unverified");
  // The next delta on an advanced base would omit the unverified upstream interactions.
  if (coverage.status === "unbounded" || (replay && incomplete))
    return { ...facts, outcome: "full_review_required" };
  if (findings.some((finding) => finding.blocksAcceptance)) return { ...facts, outcome: "issues" };
  if (incomplete) {
    return { ...facts, outcome: "incomplete" };
  }
  return { ...facts, outcome: "verified" };
}
