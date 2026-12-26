import type { ReviewFeedbackRecord } from "../feedback/records.ts";
import { compareText } from "./report-aggregate.ts";

/** One valid persisted feedback record encountered in a saved session file. */
export interface ReviewPilotFeedbackObservation {
  readonly sourceIndex: number;
  readonly entryIndex: number;
  readonly record: ReviewFeedbackRecord;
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
