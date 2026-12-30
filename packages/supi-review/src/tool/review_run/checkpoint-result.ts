import {
  findingReferenceNumber,
  type ReviewFindingReconciliation,
  type ReviewObligation,
  validateFindingReferences,
} from "../../reconciliation-types.ts";
import type { CriteriaCoverage, ReviewFinding, TaskVerdict } from "../../types.ts";
import { REVIEW_CHECKPOINT_VERSION, stableJson } from "./checkpoint.ts";
import { requiresFullReview } from "./checkpoint-carry.ts";
import type { ReviewCheckpoint, ReviewCheckpointResult } from "./checkpoint-types.ts";
import { validateVerificationResult } from "./checkpoint-verification.ts";
import { reconcileLimitations } from "./limitations.ts";
import { deriveFollowUpVerdict, normalizeStoredFollowUpData } from "./reconciliation.ts";
import { normalizeReviewSubmission } from "./submission.ts";
import { isRecord } from "./submission-fields.ts";

/** A partial round must descend from the last recorded full review via exact predecessors. */
function mayVerify(predecessor: ReviewCheckpoint, round: ReviewCheckpoint["round"]): boolean {
  const { result } = predecessor;
  return (
    predecessor.round?.matchesCommit === true &&
    predecessor.assignment.task.mode === "change" &&
    !requiresFullReview(result) &&
    round?.lastFullCheckpointId === predecessor.round.lastFullCheckpointId
  );
}

/** Compare both durable copies and validate the assessment transition against its parent. */
export function validateResults(
  raw: Record<string, unknown>,
  result: Record<string, unknown>,
  predecessor: ReviewCheckpoint | undefined,
  round: ReviewCheckpoint["round"],
): { result: ReviewCheckpointResult } | { error: string } {
  const invalid = { error: "Saved Review checkpoint does not match its completed task result." };
  if (!isRecord(raw.result)) return invalid;
  if (
    predecessor?.result.assessment === "verification" &&
    raw.version !== REVIEW_CHECKPOINT_VERSION
  )
    return invalid;
  if (raw.result.assessment === "verification") {
    if (
      raw.version !== REVIEW_CHECKPOINT_VERSION ||
      result.mode !== "change" ||
      !predecessor ||
      !mayVerify(predecessor, round)
    )
      return { error: "Saved Review checkpoint has invalid verification ancestry." };
    return validateVerificationResult(result, raw.result, predecessor, Boolean(round?.replayTree));
  }
  return validateFullResult(raw.result, result, predecessor, raw.version);
}

function validateFullResult(
  stored: Record<string, unknown>,
  result: Record<string, unknown>,
  predecessor: ReviewCheckpoint | undefined,
  version: unknown,
): { result: ReviewCheckpointResult } | { error: string } {
  const invalid = { error: "Saved Review checkpoint does not match its completed task result." };
  const checkpointResult = validateCheckpointResult(stored, false, true);
  if ("error" in checkpointResult) return checkpointResult;
  const storedResult = validateCheckpointResult(result, true, false);
  if ("error" in storedResult) return storedResult;
  const { findingReferences, nextFindingNumber } = checkpointResult.result;
  let history: ReturnType<typeof reconcileLimitations>;
  try {
    history = reconcileLimitations(
      predecessor?.result.accepted,
      result.reopened,
      storedResult.result.findings,
    );
  } catch {
    return invalid;
  }
  const accepted = history.accepted.length ? history.accepted : undefined;
  if (
    canonicalResult(checkpointResult.result) !== canonicalResult(storedResult.result) ||
    !findingReferences ||
    nextFindingNumber === undefined ||
    ((version === REVIEW_CHECKPOINT_VERSION || result.findingReferences !== undefined) &&
      stableJson(result.findingReferences) !== stableJson(findingReferences)) ||
    stableJson(stored.accepted) !== stableJson(accepted) ||
    stableJson(stored.reopened) !== stableJson(result.reopened) ||
    (result.reopened !== undefined &&
      (version !== REVIEW_CHECKPOINT_VERSION || !history.reopened.length)) ||
    result.accepted !== undefined
  )
    return invalid;
  return {
    result: {
      ...checkpointResult.result,
      findingReferences,
      nextFindingNumber,
      ...(accepted ? { accepted } : {}),
      ...(history.reopened.length ? { reopened: history.reopened } : {}),
    },
  };
}

const VERDICTS = new Set<TaskVerdict>(["pass", "pass_with_findings", "issues", "incomplete"]);

/** Validated result fields shared by checkpoint records and model-facing task results. */
interface ValidatedTaskResult {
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
function canonicalResult(result: ValidatedTaskResult): string {
  return stableJson({
    verdict: result.verdict,
    summary: result.summary,
    findings: result.findings,
    criteriaCoverage: result.criteriaCoverage,
    reconciliation: result.reconciliation ?? null,
    obligations: result.obligations,
  });
}

function validatedFindingReferences(
  value: unknown,
  findingCount: number,
  followUp: {
    readonly reconciliation?: ReviewFindingReconciliation[];
    readonly obligations: ReviewObligation[];
  },
): string[] {
  const validation = validateFindingReferences(value, findingCount, followUp);
  if ("error" in validation) {
    throw new Error(
      validation.error === "reused"
        ? "Saved Review finding references reuse a predecessor reference."
        : "Saved Review finding references are invalid.",
    );
  }
  return validation.references;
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
function validateCheckpointResult(
  value: unknown,
  requireStatus: boolean,
  requireFindingReferences: boolean,
): { result: ValidatedTaskResult } | { error: string } {
  if (!isRecord(value)) return { error: "Saved Review checkpoint result is invalid." };
  const raw = value;
  if (requireStatus && raw.status !== "completed") {
    return { error: "Saved Review checkpoint result is invalid." };
  }
  if (
    (raw.assessment !== undefined && raw.assessment !== "full") ||
    "outcome" in raw ||
    "coverage" in raw ||
    typeof raw.verdict !== "string" ||
    !VERDICTS.has(raw.verdict as TaskVerdict) ||
    typeof raw.summary !== "string" ||
    !Array.isArray(raw.findings) ||
    !isRecord(raw.criteriaCoverage)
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
      ? validatedFindingReferences(raw.findingReferences, normalized.findings.length, followUp)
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
