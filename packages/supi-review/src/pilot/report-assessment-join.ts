import { comparisonMembers, submittedAssessments } from "../feedback/comparison.ts";
import { duplicateLinkRejection } from "../feedback/duplicate-links.ts";
import type { ReviewFeedbackRecord, ReviewFindingAssessment } from "../feedback/records.ts";
import { findingReferenceKey } from "../feedback/records.ts";
import { secondOpinionPilotActive } from "../pilot-rollout.ts";
import type { ReviewPilotCompletionRecord, ReviewPilotStartRecord } from "./records.ts";
import { taskComparisonKey } from "./report-aggregate.ts";
import type {
  ReviewPilotJoinedAssessment,
  ReviewPilotJoinedFinding,
  ReviewPilotJoinedReview,
} from "./report-assessments.ts";
import {
  buildChain,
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
import { parsePilotRecord, pilotEntryData } from "./report-records.ts";
import type { ReviewPilotComparisonKey } from "./report-types.ts";

/** Inputs collected from saved session histories for joining Finding Assessments. */
export interface JoinReviewPilotAssessmentsInput {
  readonly starts: ReadonlyMap<string, ReviewPilotStartRecord>;
  readonly completions: ReadonlyMap<string, ReviewPilotCompletionRecord>;
  /** Validation only. Never count these reports or their independent histories. */
  readonly outsideCompletions?: ReadonlyMap<string, ReviewPilotCompletionRecord>;
  readonly feedback: readonly ReviewPilotFeedbackObservation[];
  readonly anchors: ReadonlyMap<string, readonly ReviewPilotAnchorObservation[]>;
  readonly sessions: readonly (readonly unknown[])[];
}

/** Joined Reviews and the count of connected report groups whose feedback histories diverged. */
export interface ReviewPilotAssessmentJoin {
  /** Branches witnessing both the selected feedback history and collected membership. */
  readonly branches: ReadonlyMap<string, ReadonlySet<number>>;
  readonly reviews: readonly ReviewPilotJoinedReview[];
  /** Cross-linked components (including isolated Reviews) with more than one maximal, non-prefix feedback history after collapsing copies. */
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
) {
  for (const chain of [...chains].sort(compareFeedbackChains).reverse()) {
    for (const record of chain.records) {
      for (const assessment of record.assessments) applyAssessment(reports, record, assessment);
    }
    if ([...reports.values()].some((report) => report.effective.size)) return chain.key;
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
  reports: ReadonlyMap<string, JoinedReport>,
) {
  const parents = new Map<string, string>();
  function groupFor(id: string): string {
    let root = id;
    while (parents.has(root)) root = parents.get(root) ?? root;
    return root;
  }
  function connect(record: ReviewFeedbackRecord) {
    for (const assessment of record.assessments) {
      const target = assessment.duplicateOf;
      if (!target?.executionId || target.executionId === record.executionId) continue;
      if (
        !reports.get(record.executionId)?.findingKeys.has(findingReferenceKey(assessment)) ||
        !reports.get(target.executionId)?.findingKeys.has(findingReferenceKey(target))
      )
        continue;
      // A cycle can only be rejected within an already connected component.
      const source = groupFor(record.executionId);
      const destination = groupFor(target.executionId);
      if (source !== destination) parents.set(source, destination);
    }
  }
  const owned: ReviewPilotFeedbackObservation[] = [];
  for (const observation of input.feedback) {
    const { sourceIndex, entryIndex, record } = observation;
    const topology = topologies[sourceIndex];
    const session = input.sessions[sourceIndex];
    if (!session || !topology || !reports.has(record.executionId)) continue;
    const path = topology.hasTreeLinks ? ancestors(topology, entryIndex) : undefined;
    const above = (index: number) => (path ? path.has(index) : index < entryIndex);
    if (
      !input.anchors
        .get(record.executionId)
        ?.some((anchor) => anchor.sourceIndex === sourceIndex && above(anchor.entryIndex))
    )
      continue;
    const assessments = submittedAssessments(record, () =>
      session.filter((_, index) => above(index)),
    );
    connect({ ...record, assessments });
    if (assessments.length) owned.push({ ...observation, record: { ...record, assessments } });
  }
  return { groupFor, owned };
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

/** Enumerate distinct saved ancestries, not a union of sibling completions. */
function* branchHistories(
  input: JoinReviewPilotAssessmentsInput,
  topologies: readonly EntryTopology[],
  owned: readonly ReviewPilotFeedbackObservation[],
) {
  for (const [source, entries] of input.sessions.entries()) {
    if (!entries.length) continue;
    const tree = topologies[source];
    if (!tree) continue;
    const feedback = owned.filter((item) => item.sourceIndex === source);
    if (!tree.hasTreeLinks) {
      yield { entries, feedback };
      continue;
    }
    const parents = new Set(tree.parentIndex.values());
    for (const tip of entries.keys()) {
      if (parents.has(tip)) continue;
      const path = ancestors(tree, tip).add(tip);
      yield {
        entries: entries.filter((_, index) => path.has(index)),
        feedback: feedback.filter((item) => path.has(item.entryIndex)),
      };
    }
  }
}

/** A copied execution ID alone cannot attest a different start or completion. */
function branchMembers(input: JoinReviewPilotAssessmentsInput, entries: readonly unknown[]) {
  const { members } = comparisonMembers(entries);
  for (const entry of entries) {
    const record = parsePilotRecord(pilotEntryData(entry)?.data);
    if (!record || !members.has(record.executionId)) continue;
    const expected = record.kind === "review-start" ? input.starts : input.completions;
    const selected = expected.get(record.executionId);
    if (selected !== record && JSON.stringify(record) !== JSON.stringify(selected))
      members.delete(record.executionId);
  }
  return members;
}

/** A global join can select unrelated histories independently. Only compare results when
 * one saved ancestry contains the selected records and judgments for every participant. */
function comparisonBranches(
  input: JoinReviewPilotAssessmentsInput,
  topologies: readonly EntryTopology[],
  { owned, groupFor }: ReturnType<typeof ownedFeedback>,
  selected: ReadonlyMap<string, string>,
) {
  const branches = new Map<string, Set<number>>();
  if (!secondOpinionPilotActive) return branches;
  let branch = 0;
  for (const { entries, feedback } of branchHistories(input, topologies, owned)) {
    branch++;
    const members = branchMembers(input, entries);
    const histories = new Map<string, ReviewPilotFeedbackObservation[]>();
    for (const item of feedback) {
      const group = groupFor(item.record.executionId);
      const observations = histories.get(group) ?? [];
      observations.push(item);
      histories.set(group, observations);
    }
    for (const id of members.keys()) {
      const group = groupFor(id);
      if (buildChain(histories.get(group) ?? [])?.key !== selected.get(group)) continue;
      const witnesses = branches.get(id) ?? new Set<number>();
      witnesses.add(branch);
      branches.set(id, witnesses);
    }
  }
  return branches;
}

/** Select one maximal history for a validated comparison, so corrections and cycles are
 * resolved in branch order, never by combining independently selected sibling histories. */
export function joinReviewPilotAssessments(
  input: JoinReviewPilotAssessmentsInput,
): ReviewPilotAssessmentJoin {
  const topologies = input.sessions.map(entryTopology);
  const allReports = new Map<string, JoinedReport>();
  const observations = new Map([...(input.outsideCompletions ?? []), ...input.completions]);
  for (const completion of observations.values()) {
    const contexts = completionFindings(completion);
    allReports.set(completion.executionId, {
      measured: secondOpinionPilotActive && completion.role !== undefined,
      contexts,
      findingKeys: new Set(contexts.map((context) => context.key)),
      effective: new Map(),
    });
  }
  const { groupFor, owned } = ownedFeedback(input, topologies, allReports);
  const comparisons = new Map<string, Map<string, JoinedReport>>();
  for (const [executionId, report] of allReports) {
    const id = groupFor(executionId);
    const reports = comparisons.get(id) ?? new Map<string, JoinedReport>();
    reports.set(executionId, report);
    comparisons.set(id, reports);
  }
  const selected = new Map<string, string>();
  let divergentFeedbackHistories = 0;
  for (const [id, reports] of comparisons) {
    if (![...reports.keys()].some((key) => input.completions.has(key))) continue;
    const feedback = owned.filter((item) => groupFor(item.record.executionId) === id);
    const { maximal, divergent } = histories(input, feedback, topologies);
    if (divergent) divergentFeedbackHistories++;
    const key = selectEffectiveAssessments(reports, maximal);
    if (key) selected.set(id, key);
  }
  const reviews: ReviewPilotJoinedReview[] = [];
  for (const completion of input.completions.values()) {
    const { executionId } = completion;
    const reports = comparisons.get(groupFor(executionId));
    if (reports)
      reviews.push({ executionId, completion, findings: joinedFindings(reports, executionId) });
  }
  return {
    reviews,
    divergentFeedbackHistories,
    branches: comparisonBranches(input, topologies, { owned, groupFor }, selected),
  };
}
