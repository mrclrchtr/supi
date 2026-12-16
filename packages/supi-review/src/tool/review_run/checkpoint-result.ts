import {
  findingReferenceNumber,
  isFindingReference,
  type ReviewFindingReconciliation,
  type ReviewObligation,
} from "../../reconciliation-types.ts";
import type { CriteriaCoverage, ReviewFinding, TaskVerdict } from "../../types.ts";
import { stableJson } from "./checkpoint.ts";
import { deriveFollowUpVerdict, normalizeStoredFollowUpData } from "./reconciliation.ts";
import { normalizeReviewSubmission } from "./submission.ts";

const VERDICTS = new Set<TaskVerdict>(["pass", "pass_with_findings", "issues", "incomplete"]);

/** Validated result fields shared by checkpoint records and model-facing task results. */
export interface ValidatedTaskResult {
  readonly verdict: TaskVerdict;
  readonly summary: string;
  readonly findings: ReviewFinding[];
  readonly criteriaCoverage: CriteriaCoverage;
  readonly reconciliation?: ReviewFindingReconciliation[];
  readonly obligations: ReviewObligation[];
  /** Stable finding references; required when validating a checkpoint record result. */
  readonly findingReferences?: string[];
  /** Next unallocated finding number; required when validating a checkpoint record result. */
  readonly nextFindingNumber?: number;
}

/** Canonical JSON of the durable result fields a checkpoint and its stored result must share. */
export function canonicalResult(result: ValidatedTaskResult): string {
  return stableJson({
    verdict: result.verdict,
    summary: result.summary,
    findings: result.findings,
    criteriaCoverage: result.criteriaCoverage,
    reconciliation: result.reconciliation ?? null,
    obligations: result.obligations,
  });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function validateFindingReferences(
  value: unknown,
  findingCount: number,
  followUp: {
    readonly reconciliation?: ReviewFindingReconciliation[];
    readonly obligations: ReviewObligation[];
  },
): string[] {
  if (!Array.isArray(value) || !value.every(isFindingReference)) {
    throw new Error("Saved Review finding references are invalid.");
  }
  const references = [...(value as string[])];
  if (references.length !== findingCount || new Set(references).size !== references.length) {
    throw new Error("Saved Review finding references are invalid.");
  }
  const numbers = references.map((reference) => findingReferenceNumber(reference) as number);
  if (numbers.some((number, index) => index > 0 && number <= numbers[index - 1])) {
    throw new Error("Saved Review finding references are invalid.");
  }
  const unavailable = new Set([
    ...followUp.obligations.map((obligation) => obligation.reference),
    ...(followUp.reconciliation ?? []).map((entry) => entry.reference),
  ]);
  if (references.some((reference) => unavailable.has(reference))) {
    throw new Error("Saved Review finding references reuse a predecessor reference.");
  }
  return references;
}

function validateNextFindingNumber(
  value: unknown,
  findingReferences: readonly string[],
  followUp: {
    readonly reconciliation?: ReviewFindingReconciliation[];
    readonly obligations: ReviewObligation[];
  },
): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error("Saved Review finding numbering is invalid.");
  }
  const references = [
    ...findingReferences,
    ...followUp.obligations.map((obligation) => obligation.reference),
    ...(followUp.reconciliation ?? []).map((entry) => entry.reference),
  ];
  for (const reference of references) {
    const number = findingReferenceNumber(reference);
    if (number === undefined || number >= value) {
      throw new Error("Saved Review finding numbering is inconsistent.");
    }
  }
  return value;
}

/**
 * Validate a stored result or checkpoint record result, normalize its findings and follow-up data,
 * derive the follow-up verdict, and on request require consistent finding references and numbering.
 */
export function validateCheckpointResult(
  value: unknown,
  requireStatus: boolean,
  requireFindingReferences: boolean,
): { result: ValidatedTaskResult } | { error: string } {
  const raw = asRecord(value);
  if (!raw || (requireStatus && raw.status !== "completed")) {
    return { error: "Saved Review checkpoint result is invalid." };
  }
  if (
    typeof raw.verdict !== "string" ||
    !VERDICTS.has(raw.verdict as TaskVerdict) ||
    typeof raw.summary !== "string" ||
    !Array.isArray(raw.findings) ||
    !asRecord(raw.criteriaCoverage)
  ) {
    return { error: "Saved Review checkpoint result is invalid." };
  }
  try {
    const normalized = normalizeReviewSubmission({
      summary: raw.summary,
      findings: raw.findings as ReviewFinding[],
      criteriaCoverage: raw.criteriaCoverage as CriteriaCoverage,
    });
    const followUp = normalizeStoredFollowUpData({
      reconciliation: raw.reconciliation,
      obligations: raw.obligations,
      findings: normalized.findings,
    });
    const verdict = followUp.reconciliation
      ? deriveFollowUpVerdict(
          normalized.findingCounts,
          normalized.criteriaCoverage,
          followUp.obligations,
        )
      : normalized.verdict;
    if (verdict !== raw.verdict) {
      return { error: "Saved Review checkpoint result is inconsistent." };
    }
    const findingReferences = requireFindingReferences
      ? validateFindingReferences(raw.findingReferences, normalized.findings.length, followUp)
      : undefined;
    const nextFindingNumber =
      findingReferences === undefined
        ? undefined
        : validateNextFindingNumber(raw.nextFindingNumber, findingReferences, followUp);
    return {
      result: {
        verdict,
        summary: normalized.summary,
        findings: normalized.findings,
        criteriaCoverage: normalized.criteriaCoverage,
        obligations: followUp.obligations,
        ...(followUp.reconciliation ? { reconciliation: followUp.reconciliation } : {}),
        ...(findingReferences !== undefined ? { findingReferences } : {}),
        ...(nextFindingNumber !== undefined ? { nextFindingNumber } : {}),
      },
    };
  } catch {
    return { error: "Saved Review checkpoint result is invalid." };
  }
}
