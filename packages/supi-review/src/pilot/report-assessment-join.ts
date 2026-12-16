import type {
  FindingReference,
  ReviewFeedbackRecord,
  ReviewFindingAssessment,
} from "../feedback/records.ts";
import { findingReferenceKey, sameFindingReference } from "../feedback/records.ts";
import type { ReviewPilotCompletionRecord } from "./records.ts";
import { compareText, taskComparisonKey } from "./report-aggregate.ts";
import type {
  ReviewPilotJoinedAssessment,
  ReviewPilotJoinedFinding,
  ReviewPilotJoinedReview,
} from "./report-assessments.ts";
import type {
  ReviewPilotAnchorObservation,
  ReviewPilotFeedbackObservation,
} from "./report-records.ts";
import type { ReviewPilotComparisonKey } from "./report-types.ts";

/** Inputs collected from saved session histories for joining Finding Assessments. */
export interface JoinReviewPilotAssessmentsInput {
  readonly completions: ReadonlyMap<string, ReviewPilotCompletionRecord>;
  readonly feedback: readonly ReviewPilotFeedbackObservation[];
  readonly anchors: ReadonlyMap<string, readonly ReviewPilotAnchorObservation[]>;
  readonly sessions: readonly (readonly unknown[])[];
}

interface EntryTopology {
  readonly parentIndex: Map<number, number>;
  readonly hasTreeLinks: boolean;
}

function entryTopology(entries: readonly unknown[]): EntryTopology {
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

interface FindingContext {
  readonly taskId: string;
  readonly findingPosition: number;
  readonly key: string;
  readonly comparison: ReviewPilotComparisonKey;
}

function completionFindings(completion: ReviewPilotCompletionRecord): FindingContext[] {
  const contexts: FindingContext[] = [];
  for (const task of completion.tasks) {
    if (task.status !== "completed" || !task.findings) continue;
    const comparison = taskComparisonKey(task);
    for (let findingPosition = 0; findingPosition < task.findings.length; findingPosition++) {
      const taskId = task.taskId;
      contexts.push({
        taskId,
        findingPosition,
        key: findingReferenceKey({ taskId, findingPosition }),
        comparison,
      });
    }
  }
  return contexts;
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
          ? [assessment.duplicateOf.taskId, assessment.duplicateOf.findingPosition]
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

interface FeedbackChain {
  readonly key: string;
  readonly records: readonly ReviewFeedbackRecord[];
  readonly tipAt: number;
}

function buildChain(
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
  return { key: identities.join("\u0001"), records, tipAt: Date.parse(tip.recordedAt) };
}

function compareChains(left: FeedbackChain, right: FeedbackChain): number {
  if (left.tipAt !== right.tipAt) return left.tipAt - right.tipAt;
  return compareText(left.key, right.key);
}

function duplicateCycle(
  effective: ReadonlyMap<string, ReviewPilotJoinedAssessment>,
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

function validDuplicateLink(
  findingKeys: ReadonlySet<string>,
  effective: ReadonlyMap<string, ReviewPilotJoinedAssessment>,
  reference: FindingReference,
  duplicateOf: FindingReference | undefined,
): boolean {
  if (!duplicateOf) return true;
  const key = findingReferenceKey(reference);
  const duplicateKey = findingReferenceKey(duplicateOf);
  if (!findingKeys.has(duplicateKey)) return false;
  if (sameFindingReference(duplicateOf, reference)) return false;
  return !duplicateCycle(effective, key, duplicateKey);
}

function applyAssessment(
  findingKeys: ReadonlySet<string>,
  effective: Map<string, ReviewPilotJoinedAssessment>,
  record: ReviewFeedbackRecord,
  assessment: ReviewFindingAssessment,
): void {
  const reference: FindingReference = {
    taskId: assessment.taskId,
    findingPosition: assessment.findingPosition,
  };
  if (!findingKeys.has(findingReferenceKey(reference))) return;
  const duplicateOf = assessment.duplicateOf;
  if (!validDuplicateLink(findingKeys, effective, reference, duplicateOf)) return;
  effective.set(findingReferenceKey(reference), {
    correctness: assessment.correctness,
    relevance: assessment.relevance,
    ...(duplicateOf
      ? {
          duplicateOf: {
            taskId: duplicateOf.taskId,
            findingPosition: duplicateOf.findingPosition,
          },
        }
      : {}),
    ...(record.assessingModelId ? { assessingModelId: record.assessingModelId } : {}),
  });
}

function applyAssessmentChain(
  findingKeys: ReadonlySet<string>,
  records: readonly ReviewFeedbackRecord[],
): Map<string, ReviewPilotJoinedAssessment> {
  const effective = new Map<string, ReviewPilotJoinedAssessment>();
  for (const record of records) {
    for (const assessment of record.assessments) {
      applyAssessment(findingKeys, effective, record, assessment);
    }
  }
  return effective;
}

interface ChainLookupContext {
  readonly executionId: string;
  readonly anchorIndexes: ReadonlyMap<string, ReadonlyMap<number, Set<number>>>;
  readonly topologyFor: (sourceIndex: number) => EntryTopology | undefined;
  readonly feedbackByEntry: ReadonlyMap<
    number,
    ReadonlyMap<number, ReviewPilotFeedbackObservation>
  >;
}

function linearChainObservations(
  context: ChainLookupContext,
  observation: ReviewPilotFeedbackObservation,
  candidates: readonly ReviewPilotFeedbackObservation[],
): ReviewPilotFeedbackObservation[] | undefined {
  const sourceAnchors = context.anchorIndexes
    .get(context.executionId)
    ?.get(observation.sourceIndex);
  if (!sourceAnchors) return undefined;
  let owned = false;
  for (const anchor of sourceAnchors) {
    if (anchor < observation.entryIndex) {
      owned = true;
      break;
    }
  }
  if (!owned) return undefined;
  return candidates
    .filter(
      (candidate) =>
        candidate.sourceIndex === observation.sourceIndex &&
        candidate.entryIndex <= observation.entryIndex,
    )
    .sort((left, right) => left.entryIndex - right.entryIndex);
}

function treeChainObservations(
  context: ChainLookupContext,
  observation: ReviewPilotFeedbackObservation,
): ReviewPilotFeedbackObservation[] | undefined {
  const sourceAnchors = context.anchorIndexes
    .get(context.executionId)
    ?.get(observation.sourceIndex);
  const topology = context.topologyFor(observation.sourceIndex);
  if (!sourceAnchors || !topology) return undefined;
  const ancestors: ReviewPilotFeedbackObservation[] = [];
  const visited = new Set<number>();
  let owned = false;
  let current = topology.parentIndex.get(observation.entryIndex);
  while (current !== undefined && !visited.has(current)) {
    visited.add(current);
    if (sourceAnchors.has(current)) owned = true;
    const ancestor = context.feedbackByEntry.get(observation.sourceIndex)?.get(current);
    if (ancestor?.record.executionId === context.executionId) ancestors.push(ancestor);
    current = topology.parentIndex.get(current);
  }
  if (!owned) return undefined;
  ancestors.reverse();
  return [...ancestors, observation];
}

function chainForObservation(
  context: ChainLookupContext,
  observation: ReviewPilotFeedbackObservation,
  candidates: readonly ReviewPilotFeedbackObservation[],
): FeedbackChain | undefined {
  const topology = context.topologyFor(observation.sourceIndex);
  if (!topology) return undefined;
  const observations = topology.hasTreeLinks
    ? treeChainObservations(context, observation)
    : linearChainObservations(context, observation, candidates);
  return observations ? buildChain(observations) : undefined;
}

function collectFeedbackChains(
  context: ChainLookupContext,
  candidates: readonly ReviewPilotFeedbackObservation[],
): Map<string, FeedbackChain> {
  const chains = new Map<string, FeedbackChain>();
  for (const observation of candidates) {
    const chain = chainForObservation(context, observation, candidates);
    if (chain && !chains.has(chain.key)) chains.set(chain.key, chain);
  }
  return chains;
}

function selectEffectiveAssessments(
  findingKeys: ReadonlySet<string>,
  chains: ReadonlyMap<string, FeedbackChain>,
): Map<string, ReviewPilotJoinedAssessment> {
  const best = [...chains.values()]
    .map((chain) => ({ chain, effective: applyAssessmentChain(findingKeys, chain.records) }))
    .filter((entry) => entry.effective.size > 0)
    .sort((left, right) => compareChains(left.chain, right.chain))
    .at(-1);
  return best?.effective ?? new Map<string, ReviewPilotJoinedAssessment>();
}

function joinedFindings(
  contexts: readonly FindingContext[],
  effective: ReadonlyMap<string, ReviewPilotJoinedAssessment>,
): ReviewPilotJoinedFinding[] {
  return contexts.map((context) => {
    const assessment = effective.get(context.key);
    return {
      taskId: context.taskId,
      findingPosition: context.findingPosition,
      comparison: context.comparison,
      ...(assessment ? { assessment } : {}),
    };
  });
}

function anchorIndexesByExecution(
  anchors: ReadonlyMap<string, readonly ReviewPilotAnchorObservation[]>,
): Map<string, Map<number, Set<number>>> {
  const result = new Map<string, Map<number, Set<number>>>();
  for (const [executionId, observations] of anchors) {
    const bySource = new Map<number, Set<number>>();
    for (const observation of observations) {
      let indexes = bySource.get(observation.sourceIndex);
      if (!indexes) {
        indexes = new Set();
        bySource.set(observation.sourceIndex, indexes);
      }
      indexes.add(observation.entryIndex);
    }
    result.set(executionId, bySource);
  }
  return result;
}

function feedbackIndex(
  feedback: readonly ReviewPilotFeedbackObservation[],
): Map<number, Map<number, ReviewPilotFeedbackObservation>> {
  const result = new Map<number, Map<number, ReviewPilotFeedbackObservation>>();
  for (const observation of feedback) {
    let bySource = result.get(observation.sourceIndex);
    if (!bySource) {
      bySource = new Map();
      result.set(observation.sourceIndex, bySource);
    }
    bySource.set(observation.entryIndex, observation);
  }
  return result;
}

/**
 * Join saved feedback records to the original findings of selected Reviews on their owning
 * session history. Repeated copies collapse by record identity, unrelated branches stay isolated,
 * and one linear correction chain applies the latest valid assessment per finding.
 */
export function joinReviewPilotAssessments(
  input: JoinReviewPilotAssessmentsInput,
): ReviewPilotJoinedReview[] {
  const feedbackByEntry = feedbackIndex(input.feedback);
  const anchorIndexes = anchorIndexesByExecution(input.anchors);
  const topologies = new Map<number, EntryTopology>();
  const topologyFor = (sourceIndex: number): EntryTopology | undefined => {
    const entries = input.sessions[sourceIndex];
    if (!entries) return undefined;
    let topology = topologies.get(sourceIndex);
    if (!topology) {
      topology = entryTopology(entries);
      topologies.set(sourceIndex, topology);
    }
    return topology;
  };

  const joined: ReviewPilotJoinedReview[] = [];
  for (const completion of input.completions.values()) {
    const contexts = completionFindings(completion);
    const findingKeys = new Set(contexts.map((context) => context.key));
    const candidates = input.feedback.filter(
      (observation) => observation.record.executionId === completion.executionId,
    );
    const context: ChainLookupContext = {
      executionId: completion.executionId,
      anchorIndexes,
      topologyFor,
      feedbackByEntry,
    };
    const chains = collectFeedbackChains(context, candidates);
    const effective = selectEffectiveAssessments(findingKeys, chains);
    joined.push({
      executionId: completion.executionId,
      completion,
      findings: joinedFindings(contexts, effective),
    });
  }
  return joined;
}
