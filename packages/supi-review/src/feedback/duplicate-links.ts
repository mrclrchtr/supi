import { type FindingReference, findingReferenceKey, sameFindingReference } from "./records.ts";

/** Reasons a duplicate link inside one submitted or saved assessment can be invalid. */
export const DUPLICATE_LINK_REJECTION_REASONS = ["unknown", "foreign", "self", "cycle"] as const;
/** Why one duplicate link was rejected. */
export type DuplicateLinkRejectionReason = (typeof DUPLICATE_LINK_REJECTION_REASONS)[number];

/** Assessment shape that carries an optional duplicate link; shared by feedback and pilot joins. */
export interface DuplicateLinkAssessment {
  readonly duplicateOf?: FindingReference;
}

function duplicateLinkCycle(
  effective: ReadonlyMap<string, DuplicateLinkAssessment>,
  key: string,
  targetKey: string,
): boolean {
  let current: string | undefined = targetKey;
  const visited = new Set<string>();
  while (current !== undefined) {
    if (current === key) return true;
    if (visited.has(current)) return false;
    visited.add(current);
    const duplicateOf: FindingReference | undefined = effective.get(current)?.duplicateOf;
    current = duplicateOf ? findingReferenceKey(duplicateOf) : undefined;
  }
  return false;
}

/** Validate one duplicate link against the known findings and existing duplicate links. */
export function duplicateLinkRejection(input: {
  readonly findingKeys: ReadonlySet<string>;
  readonly otherFindingKeys?: ReadonlySet<string>;
  readonly effective: ReadonlyMap<string, DuplicateLinkAssessment>;
  readonly reference: FindingReference;
  readonly duplicateOf: FindingReference;
}): DuplicateLinkRejectionReason | undefined {
  const { findingKeys, otherFindingKeys, effective, reference, duplicateOf } = input;
  const duplicateKey = findingReferenceKey(duplicateOf);
  if (!findingKeys.has(duplicateKey)) {
    return otherFindingKeys?.has(duplicateKey) ? "foreign" : "unknown";
  }
  if (sameFindingReference(duplicateOf, reference)) return "self";
  return duplicateLinkCycle(effective, findingReferenceKey(reference), duplicateKey)
    ? "cycle"
    : undefined;
}
