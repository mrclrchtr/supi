import { type DuplicateTarget, type FindingReference, findingReferenceKey } from "./records.ts";

/** Reasons a duplicate link inside one submitted or saved assessment can be invalid. */
export const DUPLICATE_LINK_REJECTION_REASONS = ["unknown", "foreign", "self", "cycle"] as const;
/** Why one duplicate link was rejected. */
export type DuplicateLinkRejectionReason = (typeof DUPLICATE_LINK_REJECTION_REASONS)[number];

/** Assessment shape that carries an optional duplicate link; shared by feedback and pilot joins. */
export interface DuplicateLinkAssessment {
  readonly duplicateOf?: DuplicateTarget;
}

/** One complete report's references and validated assessments, indexed by local finding key. */
export interface DuplicateLinkReport {
  readonly findingKeys: ReadonlySet<string>;
  readonly effective: ReadonlyMap<string, DuplicateLinkAssessment>;
}

/** Participants must be validated before entering the map. Local links stay relative to each hop. */
export function duplicateLinkRejection(input: {
  readonly reports: ReadonlyMap<string, DuplicateLinkReport>;
  readonly executionId: string;
  readonly otherFindingKeys?: ReadonlySet<string>;
  readonly reference: FindingReference;
  readonly duplicateOf: DuplicateTarget;
}): DuplicateLinkRejectionReason | undefined {
  const { reports, executionId, otherFindingKeys, reference, duplicateOf } = input;
  let id = duplicateOf.executionId ?? executionId;
  let key = findingReferenceKey(duplicateOf);
  const target = reports.get(id);
  if (!target) return "foreign";
  if (!target.findingKeys.has(key)) {
    return id === executionId && otherFindingKeys?.has(key) ? "foreign" : "unknown";
  }
  const source = findingReferenceKey(reference);
  if (id === executionId && key === source) return "self";
  // Only previously validated edges are present, so the existing graph is acyclic.
  for (;;) {
    const next = reports.get(id)?.effective.get(key)?.duplicateOf;
    if (!next) return undefined;
    id = next.executionId ?? id;
    key = findingReferenceKey(next);
    if (id === executionId && key === source) return "cycle";
  }
}
