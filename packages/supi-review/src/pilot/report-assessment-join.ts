import { duplicateLinkRejection } from "../feedback/duplicate-links.ts";
import type {
  FindingReference,
  ReviewFeedbackRecord,
  ReviewFindingAssessment,
} from "../feedback/records.ts";
import { findingReferenceKey } from "../feedback/records.ts";
import type { ReviewPilotCompletionRecord } from "./records.ts";
import { taskComparisonKey } from "./report-aggregate.ts";
import type {
  ReviewPilotJoinedAssessment,
  ReviewPilotJoinedFinding,
  ReviewPilotJoinedReview,
} from "./report-assessments.ts";
import {
  compareFeedbackChains,
  type EntryTopology,
  entryTopology,
  type FeedbackChain,
  maximalFeedbackChains,
  sourceFeedbackChains,
} from "./report-feedback-chains.ts";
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

/** Joined Reviews and the count of Reviews whose feedback histories diverged. */
export interface ReviewPilotAssessmentJoin {
  readonly reviews: readonly ReviewPilotJoinedReview[];
  /** Reviews with more than one maximal, non-prefix feedback history after collapsing copies. */
  readonly divergentFeedbackHistories: number;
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
  if (
    duplicateOf &&
    duplicateLinkRejection({ findingKeys, effective, reference, duplicateOf }) !== undefined
  ) {
    return;
  }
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

function selectEffectiveAssessments(
  findingKeys: ReadonlySet<string>,
  chains: readonly FeedbackChain[],
): Map<string, ReviewPilotJoinedAssessment> {
  const assessed = chains
    .map((chain) => ({ chain, effective: applyAssessmentChain(findingKeys, chain.records) }))
    .filter((entry) => entry.effective.size > 0)
    .sort((left, right) => compareFeedbackChains(left.chain, right.chain));
  return assessed.at(-1)?.effective ?? new Map<string, ReviewPilotJoinedAssessment>();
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

function feedbackBySource(
  executionId: string,
  feedback: readonly ReviewPilotFeedbackObservation[],
): Map<number, ReviewPilotFeedbackObservation[]> {
  const bySource = new Map<number, ReviewPilotFeedbackObservation[]>();
  for (const observation of feedback) {
    if (observation.record.executionId !== executionId) continue;
    const list = bySource.get(observation.sourceIndex);
    if (list) list.push(observation);
    else bySource.set(observation.sourceIndex, [observation]);
  }
  return bySource;
}

function reviewFeedbackChains(
  feedback: readonly ReviewPilotFeedbackObservation[],
  executionId: string,
  anchorIndexes: ReadonlyMap<string, ReadonlyMap<number, Set<number>>>,
  topologyFor: (sourceIndex: number) => EntryTopology | undefined,
): { maximal: readonly FeedbackChain[]; divergent: boolean } {
  const chains: FeedbackChain[] = [];
  for (const [sourceIndex, observations] of feedbackBySource(executionId, feedback)) {
    const anchors = anchorIndexes.get(executionId)?.get(sourceIndex);
    if (!anchors || anchors.size === 0) continue;
    const topology = topologyFor(sourceIndex);
    if (!topology) continue;
    observations.sort((left, right) => left.entryIndex - right.entryIndex);
    chains.push(...sourceFeedbackChains(observations, anchors, topology));
  }
  return maximalFeedbackChains(chains);
}

/**
 * Join saved feedback records to the original findings of selected Reviews on their owning
 * session history. Repeated copies collapse by record identity; unrelated branches stay isolated;
 * a prefix history never competes with the descendant that extends it; and each finding applies
 * the valid corrections of the selected history in branch order. When unrelated maximal histories
 * diverge, the longest history with at least one valid assessment wins (ties: latest tip
 * `recordedAt`, then canonical key), sibling judgments are never merged, and the Review is counted
 * as divergent.
 */
export function joinReviewPilotAssessments(
  input: JoinReviewPilotAssessmentsInput,
): ReviewPilotAssessmentJoin {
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

  const reviews: ReviewPilotJoinedReview[] = [];
  let divergentFeedbackHistories = 0;
  for (const completion of input.completions.values()) {
    const contexts = completionFindings(completion);
    const findingKeys = new Set(contexts.map((context) => context.key));
    const { maximal, divergent } = reviewFeedbackChains(
      input.feedback,
      completion.executionId,
      anchorIndexes,
      topologyFor,
    );
    const effective = selectEffectiveAssessments(findingKeys, maximal);
    if (divergent) divergentFeedbackHistories++;
    reviews.push({
      executionId: completion.executionId,
      completion,
      findings: joinedFindings(contexts, effective),
    });
  }
  return { reviews, divergentFeedbackHistories };
}
