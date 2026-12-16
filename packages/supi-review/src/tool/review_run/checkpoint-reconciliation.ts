import type { ReviewFindingReconciliation } from "../../reconciliation-types.ts";
import type { ReviewFinding } from "../../types.ts";
import type { ReviewCheckpoint } from "./checkpoint-types.ts";
import { sameFinding } from "./reconciliation.ts";

function expectedPredecessorFindings(
  parent: ReviewCheckpoint,
): Map<string, ReviewFinding> | string {
  const expected = new Map<string, ReviewFinding>();
  for (const [index, reference] of parent.result.findingReferences.entries()) {
    const finding = parent.result.findings[index];
    if (!finding || expected.has(reference)) {
      return "Saved Review context has inconsistent predecessor findings.";
    }
    expected.set(reference, finding);
  }
  for (const obligation of parent.result.obligations) {
    if (expected.has(obligation.reference)) {
      return "Saved Review context has inconsistent predecessor obligations.";
    }
    expected.set(obligation.reference, obligation.finding);
  }
  return expected;
}

function validateReconciliationEntry(
  entry: ReviewFindingReconciliation,
  expected: ReadonlyMap<string, ReviewFinding>,
  seen: Set<string>,
): string | undefined {
  const target = expected.get(entry.reference);
  if (!target) {
    return `Saved Review context reconciles unknown predecessor finding "${entry.reference}".`;
  }
  if (seen.has(entry.reference)) {
    return `Saved Review context reconciles predecessor finding "${entry.reference}" twice.`;
  }
  seen.add(entry.reference);
  if (!sameFinding(target, entry.finding)) {
    return `Saved Review context changes predecessor finding "${entry.reference}".`;
  }
  return undefined;
}

/** Validate a stored child's reconciliation against its parent's direct findings and obligations. */
export function validateStoredPredecessorReconciliation(
  parent: ReviewCheckpoint | undefined,
  child: ReviewCheckpoint,
): string | undefined {
  const reconciliation = child.result.reconciliation;
  if (!parent) {
    return reconciliation === undefined
      ? undefined
      : "Saved Review context has unexpected predecessor reconciliation.";
  }
  if (!reconciliation) return "Saved Review context is missing predecessor reconciliation.";
  const expected = expectedPredecessorFindings(parent);
  if (typeof expected === "string") return expected;
  const seen = new Set<string>();
  for (const entry of reconciliation) {
    const error = validateReconciliationEntry(entry, expected, seen);
    if (error) return error;
  }
  for (const reference of expected.keys()) {
    if (!seen.has(reference)) {
      return `Saved Review context is missing predecessor reconciliation for "${reference}".`;
    }
  }
  return undefined;
}
