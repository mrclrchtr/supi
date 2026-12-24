import { comparisonMembers } from "../feedback/comparison.ts";
import { duplicateLinkRejection } from "../feedback/duplicate-links.ts";
import type { ReviewFeedbackRecord, ReviewFindingAssessment } from "../feedback/records.ts";
import { findingReferenceKey } from "../feedback/records.ts";
import { secondOpinionPilotActive } from "../pilot-rollout.ts";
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

interface JoinedReport {
  readonly measured: boolean;
  readonly contexts: FindingContext[];
  readonly findingKeys: Set<string>;
  readonly effective: Map<string, ReviewPilotJoinedAssessment>;
}

function applyAssessment(
  reports: ReadonlyMap<string, JoinedReport>,
  record: ReviewFeedbackRecord,
  assessment: ReviewFindingAssessment,
): void {
  const { executionId } = record;
  const report = reports.get(executionId);
  const key = findingReferenceKey(assessment);
  if (!report?.findingKeys.has(key)) return;
  const { duplicateOf } = assessment;
  if (
    duplicateOf &&
    duplicateLinkRejection({ reports, executionId, reference: assessment, duplicateOf })
  )
    return;
  report.effective.set(key, {
    correctness: assessment.correctness,
    relevance: assessment.relevance,
    ...(duplicateOf
      ? {
          duplicateOf: {
            taskId: duplicateOf.taskId,
            findingPosition: duplicateOf.findingPosition,
            ...(duplicateOf.executionId && duplicateOf.executionId !== executionId
              ? { executionId: duplicateOf.executionId }
              : {}),
          },
        }
      : {}),
    ...(record.assessingModelId ? { assessingModelId: record.assessingModelId } : {}),
  });
}

function selectEffectiveAssessments(
  reports: ReadonlyMap<string, JoinedReport>,
  chains: readonly FeedbackChain[],
): void {
  for (const chain of [...chains].sort(compareFeedbackChains).reverse()) {
    for (const record of chain.records) {
      for (const assessment of record.assessments) applyAssessment(reports, record, assessment);
    }
    if ([...reports.values()].some((report) => report.effective.size)) return;
  }
}

/** Every member of a validated duplicate chain reaches the same terminal finding. */
function causeKey(
  reports: ReadonlyMap<string, JoinedReport>,
  executionId: string,
  key: string,
): string {
  let id = executionId;
  let current = key;
  for (;;) {
    const target = reports.get(id)?.effective.get(current)?.duplicateOf;
    if (!target) return JSON.stringify([id, current]);
    id = target.executionId ?? id;
    current = findingReferenceKey(target);
  }
}

function joinedFindings(
  reports: ReadonlyMap<string, JoinedReport>,
  executionId: string,
): ReviewPilotJoinedFinding[] {
  const report = reports.get(executionId);
  if (!report) return [];
  return report.contexts.map((context) => {
    const assessment = report.effective.get(context.key);
    return {
      taskId: context.taskId,
      findingPosition: context.findingPosition,
      comparison: context.comparison,
      ...(report.measured ? { causeKey: causeKey(reports, executionId, context.key) } : {}),
      ...(assessment ? { assessment } : {}),
    };
  });
}

function ancestors(topology: EntryTopology, index: number): Set<number> {
  const indexes = new Set<number>();
  let current = topology.parentIndex.get(index);
  while (current !== undefined && !indexes.has(current)) {
    indexes.add(current);
    current = topology.parentIndex.get(current);
  }
  return indexes;
}

interface History {
  readonly observations: ReviewPilotFeedbackObservation[];
  readonly anchors: Set<number>;
}

/** Filter links at the observation, not at the branch tip: later deliveries never repair a
 * premature reference. Keep local assessments even when a comparison cannot be proven. */
function ownedFeedback(
  input: JoinReviewPilotAssessmentsInput,
  topologies: readonly EntryTopology[],
) {
  const groups = new Map<string, string>();
  const owned: ReviewPilotFeedbackObservation[] = [];
  for (const observation of input.feedback) {
    const { sourceIndex, entryIndex, record } = observation;
    const topology = topologies[sourceIndex];
    const session = input.sessions[sourceIndex];
    if (!session || !topology || !input.completions.has(record.executionId)) continue;
    const path = topology.hasTreeLinks ? ancestors(topology, entryIndex) : undefined;
    const above = (index: number) => (path ? path.has(index) : index < entryIndex);
    if (
      !input.anchors
        .get(record.executionId)
        ?.some((anchor) => anchor.sourceIndex === sourceIndex && above(anchor.entryIndex))
    )
      continue;
    const members = secondOpinionPilotActive
      ? comparisonMembers(session.filter((_, index) => above(index)))
      : new Map<string, string>();
    const primary = members.get(record.executionId);
    if (primary) groups.set(record.executionId, primary);
    const assessments = record.assessments.filter(({ duplicateOf }) => {
      const id = duplicateOf?.executionId;
      if (id === undefined || id === record.executionId) return true;
      if (!primary || members.get(id) !== primary || !input.completions.has(id)) return false;
      groups.set(id, primary);
      return true;
    });
    if (assessments.length) owned.push({ ...observation, record: { ...record, assessments } });
  }
  return { groups, owned };
}

function histories(
  input: JoinReviewPilotAssessmentsInput,
  observations: readonly ReviewPilotFeedbackObservation[],
  topologies: readonly EntryTopology[],
) {
  const sources = new Map<number, History>();
  for (const observation of observations) {
    const { sourceIndex, record } = observation;
    const history = sources.get(sourceIndex) ?? { observations: [], anchors: new Set<number>() };
    history.observations.push(observation);
    for (const anchor of input.anchors.get(record.executionId) ?? []) {
      if (anchor.sourceIndex === sourceIndex) history.anchors.add(anchor.entryIndex);
    }
    sources.set(sourceIndex, history);
  }
  const chains: FeedbackChain[] = [];
  for (const [index, history] of sources) {
    const topology = topologies[index];
    if (topology)
      chains.push(...sourceFeedbackChains(history.observations, history.anchors, topology));
  }
  return maximalFeedbackChains(chains);
}

/** Select one maximal history for a validated comparison, so corrections and cycles are
 * resolved in branch order, never by combining independently selected sibling histories. */
export function joinReviewPilotAssessments(
  input: JoinReviewPilotAssessmentsInput,
): ReviewPilotAssessmentJoin {
  const topologies = input.sessions.map(entryTopology);
  const { groups, owned } = ownedFeedback(input, topologies);
  const comparisons = new Map<string, Map<string, JoinedReport>>();
  const groupFor = (id: string) => groups.get(id) ?? id;
  for (const completion of input.completions.values()) {
    const id = groupFor(completion.executionId);
    const reports = comparisons.get(id) ?? new Map<string, JoinedReport>();
    const contexts = completionFindings(completion);
    reports.set(completion.executionId, {
      measured: secondOpinionPilotActive && completion.role !== undefined,
      contexts,
      findingKeys: new Set(contexts.map((context) => context.key)),
      effective: new Map(),
    });
    comparisons.set(id, reports);
  }
  let divergentFeedbackHistories = 0;
  for (const [id, reports] of comparisons) {
    const feedback = owned.filter((item) => groupFor(item.record.executionId) === id);
    const { maximal, divergent } = histories(input, feedback, topologies);
    if (divergent) divergentFeedbackHistories++;
    selectEffectiveAssessments(reports, maximal);
  }
  const reviews: ReviewPilotJoinedReview[] = [];
  for (const completion of input.completions.values()) {
    const { executionId } = completion;
    const reports = comparisons.get(groupFor(executionId));
    if (reports)
      reviews.push({ executionId, completion, findings: joinedFindings(reports, executionId) });
  }
  return { reviews, divergentFeedbackHistories };
}
