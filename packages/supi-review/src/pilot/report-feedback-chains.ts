import type { ReviewFeedbackRecord } from "../feedback/records.ts";
import { compareText } from "./report-aggregate.ts";
import type { ReviewPilotFeedbackObservation } from "./report-records.ts";

/** Session tree topology of one scanned saved-session source. */
export interface EntryTopology {
  readonly parentIndex: Map<number, number>;
  readonly hasTreeLinks: boolean;
}

/** Build the entry-index topology of one scanned saved-session source. */
export function entryTopology(entries: readonly unknown[]): EntryTopology {
  const idToIndex = new Map<string, number>();
  entries.forEach((entry, index) => {
    if (typeof entry !== "object" || entry === null) return;
    const id = (entry as { id?: unknown }).id;
    if (typeof id === "string") idToIndex.set(id, index);
  });
  const parentIndex = new Map<number, number>();
  entries.forEach((entry, index) => {
    if (typeof entry !== "object" || entry === null) return;
    const parentId = (entry as { parentId?: unknown }).parentId;
    if (typeof parentId !== "string") return;
    const parent = idToIndex.get(parentId);
    if (parent !== undefined) parentIndex.set(index, parent);
  });
  return { parentIndex, hasTreeLinks: parentIndex.size > 0 };
}

/** One maximal feedback history in branch order, with copied records collapsed. */
export interface FeedbackChain {
  readonly key: string;
  readonly identities: readonly string[];
  readonly records: readonly ReviewFeedbackRecord[];
  readonly tipAt: number;
}

function recordIdentity(record: ReviewFeedbackRecord): string {
  const assessments = record.assessments
    .map((assessment) =>
      JSON.stringify([
        assessment.taskId,
        assessment.findingPosition,
        assessment.correctness,
        assessment.relevance,
        assessment.duplicateOf
          ? [
              assessment.duplicateOf.taskId,
              assessment.duplicateOf.findingPosition,
              ...(assessment.duplicateOf.executionId &&
              assessment.duplicateOf.executionId !== record.executionId
                ? [assessment.duplicateOf.executionId]
                : []),
            ]
          : null,
      ]),
    )
    .sort(compareText);
  return JSON.stringify([
    record.executionId,
    record.recordedAt,
    record.assessingModelId ?? null,
    assessments,
  ]);
}

/** Canonical history on one ancestry, collapsing identical copies. */
export function buildChain(
  observations: readonly ReviewPilotFeedbackObservation[],
): FeedbackChain | undefined {
  const seen = new Set<string>();
  const identities: string[] = [];
  const records: ReviewFeedbackRecord[] = [];
  for (const observation of observations) {
    const identity = recordIdentity(observation.record);
    if (seen.has(identity)) continue;
    seen.add(identity);
    identities.push(identity);
    records.push(observation.record);
  }
  const tip = records.at(-1);
  if (!tip) return undefined;
  return { key: identities.join("\u0001"), identities, records, tipAt: Date.parse(tip.recordedAt) };
}

function linearSourceChain(
  observations: readonly ReviewPilotFeedbackObservation[],
  anchors: ReadonlySet<number>,
): FeedbackChain | undefined {
  let firstAnchor = Number.POSITIVE_INFINITY;
  for (const anchor of anchors) {
    if (anchor < firstAnchor) firstAnchor = anchor;
  }
  const owned = observations.filter((observation) => observation.entryIndex > firstAnchor);
  return owned.length > 0 ? buildChain(owned) : undefined;
}

interface TreeLookup {
  readonly topology: EntryTopology;
  readonly anchors: ReadonlySet<number>;
  readonly observationsByIndex: ReadonlyMap<number, ReviewPilotFeedbackObservation>;
  readonly nearestObservations: Map<number, number | undefined>;
  readonly anchorsAbove: Map<number, boolean>;
}

function nearestObservationAtOrAbove(lookup: TreeLookup, start: number): number | undefined {
  const path: number[] = [];
  const visited = new Set<number>();
  let current: number | undefined = start;
  let found: number | undefined;
  while (current !== undefined) {
    if (lookup.observationsByIndex.has(current)) {
      found = current;
      break;
    }
    if (lookup.nearestObservations.has(current)) {
      found = lookup.nearestObservations.get(current);
      break;
    }
    if (visited.has(current)) break;
    visited.add(current);
    path.push(current);
    current = lookup.topology.parentIndex.get(current);
  }
  for (const entry of path) lookup.nearestObservations.set(entry, found);
  return found;
}

function hasAnchorAtOrAbove(lookup: TreeLookup, start: number): boolean {
  const path: number[] = [];
  const visited = new Set<number>();
  let current: number | undefined = start;
  let found = false;
  while (current !== undefined) {
    if (lookup.anchors.has(current)) {
      found = true;
      break;
    }
    if (lookup.anchorsAbove.has(current)) {
      found = lookup.anchorsAbove.get(current) ?? false;
      break;
    }
    if (visited.has(current)) break;
    visited.add(current);
    path.push(current);
    current = lookup.topology.parentIndex.get(current);
  }
  for (const entry of path) lookup.anchorsAbove.set(entry, found);
  return found;
}

function observationParents(
  lookup: TreeLookup,
  observations: readonly ReviewPilotFeedbackObservation[],
): { parentObservation: Map<number, number>; withChildren: Set<number> } {
  const parentObservation = new Map<number, number>();
  const withChildren = new Set<number>();
  for (const observation of observations) {
    const parent = lookup.topology.parentIndex.get(observation.entryIndex);
    if (parent === undefined) continue;
    const nearest = nearestObservationAtOrAbove(lookup, parent);
    if (nearest === undefined) continue;
    parentObservation.set(observation.entryIndex, nearest);
    withChildren.add(nearest);
  }
  return { parentObservation, withChildren };
}

function lineage(
  lookup: TreeLookup,
  parentObservation: ReadonlyMap<number, number>,
  tip: number,
): ReviewPilotFeedbackObservation[] {
  const lineage: ReviewPilotFeedbackObservation[] = [];
  const visited = new Set<number>();
  let current: number | undefined = tip;
  while (current !== undefined && !visited.has(current)) {
    visited.add(current);
    const member = lookup.observationsByIndex.get(current);
    if (member) lineage.push(member);
    current = parentObservation.get(current);
  }
  return lineage.reverse();
}

function treeSourceChains(
  observations: readonly ReviewPilotFeedbackObservation[],
  anchors: ReadonlySet<number>,
  topology: EntryTopology,
): FeedbackChain[] {
  const lookup: TreeLookup = {
    topology,
    anchors,
    observationsByIndex: new Map(observations.map((item) => [item.entryIndex, item])),
    nearestObservations: new Map(),
    anchorsAbove: new Map(),
  };
  const { parentObservation, withChildren } = observationParents(lookup, observations);
  const chains: FeedbackChain[] = [];
  for (const observation of observations) {
    if (withChildren.has(observation.entryIndex)) continue;
    const parent = topology.parentIndex.get(observation.entryIndex);
    if (parent === undefined || !hasAnchorAtOrAbove(lookup, parent)) continue;
    const chain = buildChain(lineage(lookup, parentObservation, observation.entryIndex));
    if (chain) chains.push(chain);
  }
  return chains;
}

/** Build the maximal feedback histories of one source for one Review. */
export function sourceFeedbackChains(
  observations: readonly ReviewPilotFeedbackObservation[],
  anchors: ReadonlySet<number>,
  topology: EntryTopology,
): FeedbackChain[] {
  if (observations.length === 0) return [];
  if (!topology.hasTreeLinks) {
    const chain = linearSourceChain(observations, anchors);
    return chain ? [chain] : [];
  }
  return treeSourceChains(observations, anchors, topology);
}

function isStrictPrefix(prefix: readonly string[], chain: readonly string[]): boolean {
  if (prefix.length >= chain.length) return false;
  return prefix.every((identity, index) => identity === chain[index]);
}

/**
 * Collapse identical copies and drop prefix histories extended by another history. The remaining
 * histories are unrelated branches; two or more mean the Review's feedback history diverged.
 */
export function maximalFeedbackChains(chains: readonly FeedbackChain[]): {
  readonly maximal: readonly FeedbackChain[];
  readonly divergent: boolean;
} {
  const unique = new Map<string, FeedbackChain>();
  for (const chain of chains) {
    if (!unique.has(chain.key)) unique.set(chain.key, chain);
  }
  const candidates = [...unique.values()];
  const maximal = candidates.filter(
    (chain) =>
      !candidates.some(
        (other) => other !== chain && isStrictPrefix(chain.identities, other.identities),
      ),
  );
  return { maximal, divergent: maximal.length > 1 };
}

/**
 * Compare two surviving feedback chains. Longer histories win so descendant corrections apply in
 * branch order, not by timestamp across prefixes; equal lengths break ties by latest tip
 * `recordedAt`, then by canonical identity key.
 */
export function compareFeedbackChains(left: FeedbackChain, right: FeedbackChain): number {
  if (left.records.length !== right.records.length) {
    return left.records.length - right.records.length;
  }
  if (left.tipAt !== right.tipAt) return left.tipAt - right.tipAt;
  return compareText(left.key, right.key);
}
