import { readReviewEntry } from "../comparison/entries.ts";
import {
  branchHasReviewAnchor,
  comparisonMembers,
  submittedAssessments,
} from "../comparison/members.ts";
import type { SavedSession } from "../comparison/saved-session.ts";
import { duplicateLinkRejection } from "../feedback/duplicate-links.ts";
import type { ReviewFeedbackRecord, ReviewFindingAssessment } from "../feedback/records.ts";
import { findingReferenceKey } from "../feedback/records.ts";
import type { ReviewPilotCompletionRecord, ReviewPilotStartRecord } from "./records.ts";
import { taskComparisonKey } from "./report-aggregate.ts";
import type {
  ReviewPilotJoinedAssessment,
  ReviewPilotJoinedFinding,
  ReviewPilotJoinedReview,
} from "./report-assessments.ts";
import { branchDeliveries } from "./report-delivery.ts";
import {
  buildChain,
  compareFeedbackChains,
  type FeedbackChain,
  maximalFeedbackChains,
  type ReviewPilotFeedbackObservation,
} from "./report-feedback-chains.ts";
import type { ReviewPilotComparisonKey } from "./report-types.ts";

/** Inputs collected from saved session histories for joining Finding Assessments. */
export interface JoinReviewPilotAssessmentsInput {
  readonly starts: ReadonlyMap<string, ReviewPilotStartRecord>;
  readonly completions: ReadonlyMap<string, ReviewPilotCompletionRecord>;
  /** Validation only. Never count these reports or their independent histories. */
  readonly outsideCompletions?: ReadonlyMap<string, ReviewPilotCompletionRecord>;
  readonly feedback: readonly ReviewPilotFeedbackObservation[];
  readonly sessions: readonly SavedSession[];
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
    const comparison = taskComparisonKey(task, completion);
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
  reused: ReadonlySet<string> | undefined,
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
      ...(assessment ? { assessment } : reused?.has(context.key) ? { reused: true } : {}),
    };
  });
}

/** Filter links at the observation, not at the branch tip: later deliveries never repair a
 * premature reference. Keep local assessments even when a comparison cannot be proven. */
function ownedFeedback(
  input: JoinReviewPilotAssessmentsInput,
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
    if (!reports.has(record.executionId)) continue;
    const ancestry = input.sessions[sourceIndex]?.before(entryIndex).entries() ?? [];
    if (!branchHasReviewAnchor(ancestry, record.executionId)) continue;
    const assessments = submittedAssessments(record, () => ancestry);
    connect({ ...record, assessments });
    if (assessments.length) owned.push({ ...observation, record: { ...record, assessments } });
  }
  return { groupFor, owned };
}

/** A copied execution ID alone cannot attest a different start or completion. */
function branchMembers(input: JoinReviewPilotAssessmentsInput, entries: readonly unknown[]) {
  const { members } = comparisonMembers(entries);
  const deliveries = branchDeliveries(entries);
  const owned = new Map<string, ReadonlySet<string>>();
  for (const entry of entries) {
    const saved = readReviewEntry(entry);
    if (saved?.kind !== "start" && saved?.kind !== "completion") continue;
    const { record } = saved;
    const expected = saved.kind === "start" ? input.starts : input.completions;
    const selected = expected.get(record.executionId);
    if (selected !== record && JSON.stringify(record) !== JSON.stringify(selected)) {
      members.delete(record.executionId);
      continue;
    }
    const positions = deliveries.get(record.executionId);
    if (positions) owned.set(record.executionId, positions);
  }
  return { members, deliveries: owned };
}

function feedbackByGroup(
  indexes: readonly number[],
  observations: ReadonlyMap<number, ReviewPilotFeedbackObservation> | undefined,
  groupFor: (id: string) => string,
) {
  const histories = new Map<string, ReviewPilotFeedbackObservation[]>();
  if (!observations) return histories;
  for (const index of indexes) {
    const item = observations.get(index);
    if (!item) continue;
    const group = groupFor(item.record.executionId);
    const history = histories.get(group) ?? [];
    history.push(item);
    histories.set(group, history);
  }
  return histories;
}

/** Build each branch history once, in the same order used to witness comparison membership. */
function branchHistories(
  input: JoinReviewPilotAssessmentsInput,
  { owned, groupFor }: ReturnType<typeof ownedFeedback>,
) {
  const sources = new Map<number, Map<number, ReviewPilotFeedbackObservation>>();
  for (const item of owned) {
    const source =
      sources.get(item.sourceIndex) ?? new Map<number, ReviewPilotFeedbackObservation>();
    source.set(item.entryIndex, item);
    sources.set(item.sourceIndex, source);
  }
  const chains = new Map<string, FeedbackChain[]>();
  const saved = input.sessions.flatMap((session, source) =>
    session.branches().map((path) => {
      const histories = feedbackByGroup(path.indexes(), sources.get(source), groupFor);
      const keys = new Map<string, string>();
      for (const [group, history] of histories) {
        const chain = buildChain(history);
        if (!chain) continue;
        keys.set(group, chain.key);
        const groupChains = chains.get(group) ?? [];
        groupChains.push(chain);
        chains.set(group, groupChains);
      }
      return { ...branchMembers(input, path.entries()), keys };
    }),
  );
  return { chains, saved, groupFor };
}

/** Only compare results witnessed together on one branch with the selected judgments. */
function comparisonBranches(
  { saved, groupFor }: ReturnType<typeof branchHistories>,
  selected: ReadonlyMap<string, string>,
) {
  const branches = new Map<string, Set<number>>();
  const reused = new Map<string, ReadonlySet<string>>();
  for (const [branch, { members, keys, deliveries }] of saved.entries()) {
    for (const [id, positions] of deliveries) {
      const group = groupFor(id);
      if (!reused.has(id) && keys.get(group) === selected.get(group)) reused.set(id, positions);
    }
    for (const id of members.keys()) {
      const group = groupFor(id);
      if (keys.get(group) !== selected.get(group)) continue;
      const witnesses = branches.get(id) ?? new Set<number>();
      witnesses.add(branch);
      branches.set(id, witnesses);
    }
  }
  return { branches, reused };
}

/** Select one maximal history for a validated comparison, so corrections and cycles are
 * resolved in branch order, never by combining independently selected sibling histories. */
export function joinReviewPilotAssessments(
  input: JoinReviewPilotAssessmentsInput,
): ReviewPilotAssessmentJoin {
  const allReports = new Map<string, JoinedReport>();
  const observations = new Map([...(input.outsideCompletions ?? []), ...input.completions]);
  for (const completion of observations.values()) {
    const contexts = completionFindings(completion);
    allReports.set(completion.executionId, {
      measured: completion.role !== undefined,
      contexts,
      findingKeys: new Set(contexts.map((context) => context.key)),
      effective: new Map(),
    });
  }
  const histories = branchHistories(input, ownedFeedback(input, allReports));
  const { groupFor } = histories;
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
    const { maximal, divergent } = maximalFeedbackChains(histories.chains.get(id) ?? []);
    if (divergent) divergentFeedbackHistories++;
    const key = selectEffectiveAssessments(reports, maximal);
    if (key) selected.set(id, key);
  }
  const { branches, reused } = comparisonBranches(histories, selected);
  const reviews: ReviewPilotJoinedReview[] = [];
  for (const completion of input.completions.values()) {
    const { executionId } = completion;
    const reports = comparisons.get(groupFor(executionId));
    if (reports)
      reviews.push({
        executionId,
        completion,
        findings: joinedFindings(reports, executionId, reused.get(executionId)),
      });
  }
  return {
    reviews,
    divergentFeedbackHistories,
    branches,
  };
}
