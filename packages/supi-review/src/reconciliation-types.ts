import type { ReviewFinding } from "./types.ts";

/** Allowed dispositions of one predecessor finding, in provider-schema order. */
export const REVIEW_FINDING_DISPOSITIONS = [
  "open",
  "resolved",
  "not_applicable",
  "unverified",
] as const;

/** Disposition of one predecessor finding required by a Review Follow-up. */
export type ReviewFindingDispositionKind = (typeof REVIEW_FINDING_DISPOSITIONS)[number];

const REVIEW_FINDING_DISPOSITION_SET: ReadonlySet<string> = new Set(REVIEW_FINDING_DISPOSITIONS);

/** Whether a value is an allowed predecessor finding disposition. */
export function isReviewFindingDisposition(value: unknown): value is ReviewFindingDispositionKind {
  return typeof value === "string" && REVIEW_FINDING_DISPOSITION_SET.has(value);
}

/** Pattern for stable finding references shared by provider schemas and validation. */
export const REVIEW_FINDING_REFERENCE_PATTERN = "^F[1-9][0-9]*$";

const REVIEW_FINDING_REFERENCE_REGEX = new RegExp(REVIEW_FINDING_REFERENCE_PATTERN, "u");

/** Whether a value is a valid stable finding reference such as F1. */
export function isFindingReference(value: unknown): value is string {
  return typeof value === "string" && REVIEW_FINDING_REFERENCE_REGEX.test(value);
}

/** Numeric sequence of a stable finding reference, or undefined when invalid. */
export function findingReferenceNumber(reference: string): number | undefined {
  return isFindingReference(reference) ? Number(reference.slice(1)) : undefined;
}

/** Build a stable finding reference from its positive sequence number. */
export function formatFindingReference(number: number): string {
  return `F${number}`;
}

/** Clone a finding and its optional location so stored snapshots stay independent. */
export function cloneFinding(finding: ReviewFinding): ReviewFinding {
  return {
    ...finding,
    ...(finding.location ? { location: { ...finding.location } } : {}),
  };
}

/** One predecessor finding that a Review Follow-up must reconcile. */
export interface ReviewPredecessorFinding {
  reference: string;
  finding: ReviewFinding;
  carried: boolean;
  previousExplanation?: string;
}

/** One explained disposition submitted for a predecessor finding. */
export interface ReviewFindingDisposition {
  reference: string;
  disposition: ReviewFindingDispositionKind;
  explanation: string;
  currentFinding?: number;
}

/** Normalized disposition that retains the immutable predecessor finding snapshot. */
export interface ReviewFindingReconciliation extends ReviewFindingDisposition {
  finding: ReviewFinding;
}

/** Unverified finding carried into the next Review Follow-up round. */
export interface ReviewObligation {
  reference: string;
  finding: ReviewFinding;
  explanation: string;
}

/** Predecessor findings and obligations to reconcile for one follow-up task. */
export interface ReviewReconciliationContext {
  readonly targets: readonly ReviewPredecessorFinding[];
}
