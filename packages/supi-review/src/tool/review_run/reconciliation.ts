import {
  cloneFinding,
  isFindingReference,
  isReviewFindingDisposition,
  type ReviewFindingDisposition,
  type ReviewFindingDispositionKind,
  type ReviewFindingReconciliation,
  type ReviewObligation,
  type ReviewPredecessorFinding,
} from "../../reconciliation-types.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";
import type { CriteriaCoverage, FindingCounts, ReviewFinding, TaskVerdict } from "../../types.ts";
import { isRecord, normalizeFinding, requireText } from "./submission-fields.ts";

function normalizeReference(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} reference must be a string.`);
  const reference = value.trim();
  if (!isFindingReference(reference)) {
    throw new Error(`${label} reference "${reference}" is invalid.`);
  }
  return reference;
}

function normalizeDisposition(
  value: unknown,
  reference: string,
  label: string,
): ReviewFindingDispositionKind {
  if (!isReviewFindingDisposition(value)) {
    throw new Error(`${label} for "${reference}" has an invalid disposition.`);
  }
  return value;
}

function validateDispositionLink(input: {
  readonly disposition: ReviewFindingDispositionKind;
  readonly currentFinding: unknown;
  readonly findingCount: number;
  readonly reference: string;
  readonly label: string;
}): number | undefined {
  if (input.disposition === "open") {
    if (
      typeof input.currentFinding !== "number" ||
      !Number.isSafeInteger(input.currentFinding) ||
      input.currentFinding < 1 ||
      input.currentFinding > input.findingCount
    ) {
      throw new Error(
        `${input.label}: open disposition for "${input.reference}" must link an existing current finding${input.findingCount > 0 ? ` from 1 to ${input.findingCount}` : ""}.`,
      );
    }
    return input.currentFinding;
  }
  if (input.currentFinding !== undefined) {
    throw new Error(
      `${input.label}: disposition "${input.disposition}" for "${input.reference}" must not link a current finding.`,
    );
  }
  return undefined;
}

interface ParsedReconciliationEntry extends ReviewFindingDisposition {
  readonly finding?: ReviewFinding;
}

function parseReconciliationEntry(
  rawEntry: unknown,
  options: {
    readonly label: string;
    readonly findingCount: number;
    readonly includeFinding: boolean;
    readonly requireFinding: boolean;
  },
): ParsedReconciliationEntry {
  if (!isRecord(rawEntry)) throw new Error(`${options.label} must be an object.`);
  const reference = normalizeReference(rawEntry.reference, options.label);
  const disposition = normalizeDisposition(rawEntry.disposition, reference, options.label);
  const explanation = requireText(
    typeof rawEntry.explanation === "string" ? rawEntry.explanation : "",
    `${options.label} for "${reference}" explanation`,
    REVIEW_LIMITS.reconciliationExplanationCharacters,
  );
  const currentFinding = validateDispositionLink({
    disposition,
    currentFinding: rawEntry.currentFinding,
    findingCount: options.findingCount,
    reference,
    label: options.label,
  });
  const { unchanged } = rawEntry;
  if (unchanged !== undefined && (disposition !== "open" || typeof unchanged !== "boolean")) {
    throw new Error(`${options.label}: unchanged must be a boolean on an open disposition.`);
  }
  let finding: ReviewFinding | undefined;
  if (options.includeFinding || rawEntry.finding !== undefined) {
    if (options.requireFinding && rawEntry.finding === undefined) {
      throw new Error(`${options.label} for "${reference}" finding is missing.`);
    }
    if (rawEntry.finding !== undefined) {
      finding = normalizeFinding(rawEntry.finding, `${options.label} for "${reference}" finding`);
    }
  }
  return {
    reference,
    disposition,
    explanation,
    ...(currentFinding !== undefined ? { currentFinding } : {}),
    ...(unchanged !== undefined ? { unchanged } : {}),
    ...(finding !== undefined ? { finding } : {}),
  };
}

function reconciliationEntries(raw: unknown, label: string): unknown[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(`${label} must be an array.`);
  return raw;
}

function indexTargets(targets: readonly ReviewPredecessorFinding[]) {
  const targetByReference = new Map<string, ReviewPredecessorFinding>();
  for (const target of targets) {
    if (targetByReference.has(target.reference)) {
      throw new Error(
        `Review reconciliation targets contain duplicate reference "${target.reference}".`,
      );
    }
    targetByReference.set(target.reference, target);
  }
  return targetByReference;
}

function addSubmittedEntry(input: {
  readonly rawEntry: unknown;
  readonly index: number;
  readonly findingCount: number;
  readonly targetByReference: ReadonlyMap<string, ReviewPredecessorFinding>;
  readonly entries: Map<string, ReviewFindingDisposition>;
}): void {
  const parsed = parseReconciliationEntry(input.rawEntry, {
    label: `Review reconciliation entry ${input.index + 1}`,
    findingCount: input.findingCount,
    includeFinding: false,
    requireFinding: false,
  });
  if (!input.targetByReference.has(parsed.reference)) {
    throw new Error(`Review reconciliation has unknown predecessor finding "${parsed.reference}".`);
  }
  if (input.entries.has(parsed.reference)) {
    throw new Error(`Review reconciliation has duplicate reference "${parsed.reference}".`);
  }
  input.entries.set(parsed.reference, parsed);
}

function obligationsFromReconciliation(
  reconciliation: readonly ReviewFindingReconciliation[],
): ReviewObligation[] {
  return reconciliation
    .filter((entry) => entry.disposition === "unverified")
    .map((entry) => ({
      reference: entry.reference,
      finding: cloneFinding(entry.finding),
      explanation: entry.explanation,
    }));
}

/** Whether two normalized findings describe the same finding snapshot. */
export function sameFinding(left: ReviewFinding, right: ReviewFinding): boolean {
  return (
    left.title === right.title &&
    left.description === right.description &&
    left.blocksAcceptance === right.blocksAcceptance &&
    left.impact === right.impact &&
    left.effort === right.effort &&
    left.confidence === right.confidence &&
    left.location?.path === right.location?.path &&
    left.location?.startLine === right.location?.startLine &&
    left.location?.endLine === right.location?.endLine
  );
}

/** Validate submitted follow-up reconciliation against the predecessor targets. */
export function normalizeFollowUpReconciliation(input: {
  readonly raw: unknown;
  readonly findings: readonly ReviewFinding[];
  readonly targets: readonly ReviewPredecessorFinding[];
}): { reconciliation: ReviewFindingReconciliation[]; obligations: ReviewObligation[] } {
  const entries = reconciliationEntries(input.raw, "Review reconciliation");
  const targetByReference = indexTargets(input.targets);
  const byReference = new Map<string, ReviewFindingDisposition>();
  for (const [index, rawEntry] of entries.entries()) {
    addSubmittedEntry({
      rawEntry,
      index,
      findingCount: input.findings.length,
      targetByReference,
      entries: byReference,
    });
  }
  for (const target of input.targets) {
    if (!byReference.has(target.reference)) {
      throw new Error(
        `Review reconciliation is missing predecessor finding "${target.reference}".`,
      );
    }
  }
  const reconciliation: ReviewFindingReconciliation[] = input.targets.map((target) => {
    const entry = byReference.get(target.reference) as ReviewFindingDisposition;
    return { ...entry, finding: cloneFinding(target.finding) };
  });
  return { reconciliation, obligations: obligationsFromReconciliation(reconciliation) };
}

function storedReconciliationEntries(
  raw: unknown,
  findings: readonly ReviewFinding[],
): ReviewFindingReconciliation[] {
  const entries = reconciliationEntries(raw, "Saved Review reconciliation");
  const seen = new Set<string>();
  const reconciliation: ReviewFindingReconciliation[] = [];
  for (const [index, rawEntry] of entries.entries()) {
    const label = `Saved Review reconciliation entry ${index + 1}`;
    const parsed = parseReconciliationEntry(rawEntry, {
      label,
      findingCount: findings.length,
      includeFinding: true,
      requireFinding: true,
    });
    if (!parsed.finding) throw new Error(`${label} is invalid.`);
    if (seen.has(parsed.reference)) {
      throw new Error(`Saved Review reconciliation duplicates reference "${parsed.reference}".`);
    }
    seen.add(parsed.reference);
    reconciliation.push({ ...parsed, finding: parsed.finding });
  }
  return reconciliation;
}

function parseStoredObligation(rawObligation: unknown, index: number): ReviewObligation {
  if (!isRecord(rawObligation)) {
    throw new Error(`Saved Review obligation ${index + 1} is invalid.`);
  }
  const reference = normalizeReference(
    rawObligation.reference,
    `Saved Review obligation ${index + 1}`,
  );
  return {
    reference,
    explanation: requireText(
      typeof rawObligation.explanation === "string" ? rawObligation.explanation : "",
      `Saved Review obligation for "${reference}" explanation`,
      REVIEW_LIMITS.reconciliationExplanationCharacters,
    ),
    finding: normalizeFinding(
      rawObligation.finding,
      `Saved Review obligation for "${reference}" finding`,
    ),
  };
}

function assertStoredObligations(
  rawObligations: unknown,
  canonicalObligations: readonly ReviewObligation[],
): void {
  if (!Array.isArray(rawObligations)) {
    throw new Error("Saved Review obligations must be an array.");
  }
  if (rawObligations.length !== canonicalObligations.length) {
    throw new Error("Saved Review obligations do not match unverified reconciliation.");
  }
  const canonicalByReference = new Map(
    canonicalObligations.map((obligation) => [obligation.reference, obligation]),
  );
  const seen = new Set<string>();
  for (const [index, rawObligation] of rawObligations.entries()) {
    const obligation = parseStoredObligation(rawObligation, index);
    if (seen.has(obligation.reference)) {
      throw new Error("Saved Review obligations contain a duplicate reference.");
    }
    seen.add(obligation.reference);
    const expected = canonicalByReference.get(obligation.reference);
    if (
      !expected ||
      expected.explanation !== obligation.explanation ||
      !sameFinding(expected.finding, obligation.finding)
    ) {
      throw new Error("Saved Review obligations do not match unverified reconciliation.");
    }
  }
}

/** Validate stored follow-up reconciliation and obligations against current findings. */
export function normalizeStoredFollowUpData(input: {
  readonly reconciliation: unknown;
  readonly obligations: unknown;
  readonly findings: readonly ReviewFinding[];
}): { reconciliation?: ReviewFindingReconciliation[]; obligations: ReviewObligation[] } {
  if (input.reconciliation === undefined) {
    if (
      input.obligations !== undefined &&
      (!Array.isArray(input.obligations) || input.obligations.length > 0)
    ) {
      throw new Error("Saved Review obligations require predecessor reconciliation.");
    }
    return { obligations: [] };
  }
  const reconciliation = storedReconciliationEntries(input.reconciliation, input.findings);
  const canonicalObligations = obligationsFromReconciliation(reconciliation);
  assertStoredObligations(input.obligations, canonicalObligations);
  return { reconciliation, obligations: canonicalObligations };
}

/** Derive the follow-up verdict from current findings, coverage, and carried obligations. */
export function deriveFollowUpVerdict(
  findingCounts: FindingCounts,
  criteriaCoverage: CriteriaCoverage,
  obligations: readonly ReviewObligation[],
): TaskVerdict {
  if (findingCounts.blocking > 0) return "issues";
  if (criteriaCoverage.status === "incomplete" || obligations.length > 0) return "incomplete";
  return findingCounts.total > 0 ? "pass_with_findings" : "pass";
}
