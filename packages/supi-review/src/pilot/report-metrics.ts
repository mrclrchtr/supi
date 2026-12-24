import { feedbackEntryData, parseReviewFeedbackRecord } from "../feedback/record-validation.ts";
import { secondOpinionPilotActive } from "../pilot-rollout.ts";
import type {
  ReviewPilotCompletionRecord,
  ReviewPilotStartRecord,
  ReviewPilotTaskObservation,
} from "./records.ts";
import {
  addTaskMetrics,
  compareText,
  comparisonId,
  emptyTaskMetrics,
  finalizeTaskMetrics,
  rate,
  type TaskMetricsAccumulator,
  taskComparisonKey,
  timingSummary,
} from "./report-aggregate.ts";
import { joinReviewPilotAssessments } from "./report-assessment-join.ts";
import {
  type AssessmentMetricsAccumulator,
  addFindingAssessment,
  emptyAssessmentMetrics,
  finalizeAssessmentMetrics,
  type ReviewPilotJoinedReview,
} from "./report-assessments.ts";
import {
  addAssessingModel,
  addTaskContext,
  type ContextAccumulator,
  comparisonContext,
  emptyContext,
} from "./report-context.ts";
import {
  parsePilotRecord,
  pilotEntryData,
  type ReviewPilotAnchorObservation,
  type ReviewPilotFeedbackObservation,
} from "./report-records.ts";
import {
  addRecoveryTask,
  emptyRecovery,
  finalizeRecovery,
  type RecoveryAccumulator,
} from "./report-recovery.ts";
import { summarizeSelection } from "./report-selection.ts";
import type {
  ReviewPilotComparisonGroup,
  ReviewPilotComparisonKey,
  ReviewPilotRecoverySummary,
  ReviewPilotReportCoverage,
  ReviewPilotReportWindow,
  ReviewPilotReviewSummary,
  ReviewPilotTasksSection,
} from "./report-types.ts";
import { type ReviewUsageIndex, summarizeUsage, type TaskUsage } from "./report-usage.ts";
import {
  emptyUsefulnessMetrics,
  type ReviewPilotUsefulnessResult,
  summarizeReviewPilotUsefulness,
} from "./report-usefulness.ts";

interface ComparisonAccumulator extends TaskMetricsAccumulator, ContextAccumulator {
  usage: (TaskUsage | undefined)[];
  comparison: ReviewPilotComparisonKey;
  assessments: AssessmentMetricsAccumulator;
}

/** Aggregate result of analyzing saved pilot sessions. */
export interface ReviewPilotSessionAnalysis {
  readonly sessionsWithRecords: number;
  readonly selection?: ReturnType<typeof summarizeSelection>;
  readonly coverage: ReviewPilotReportCoverage;
  readonly reviews: ReviewPilotReviewSummary;
  readonly recovery: ReviewPilotRecoverySummary;
  readonly tasks: ReviewPilotTasksSection;
  /**
   * Internal per-Review join of saved feedback to original findings for downstream usefulness
   * and yield metrics; never serialized into the aggregate report.
   */
  readonly joinedReviews: readonly ReviewPilotJoinedReview[];
}

interface EntryLocation {
  readonly sourceIndex: number;
  readonly entryIndex: number;
}

interface CollectionState {
  readonly usage?: ReviewUsageIndex;
  readonly starts: Map<string, ReviewPilotStartRecord>;
  readonly completions: Map<string, ReviewPilotCompletionRecord>;
  readonly outsideCompletions: Map<string, ReviewPilotCompletionRecord>;
  readonly feedback: ReviewPilotFeedbackObservation[];
  readonly anchors: Map<string, ReviewPilotAnchorObservation[]>;
  readonly coverage: {
    records: number;
    invalidRecords: number;
    duplicatesSkipped: number;
    outsideWindow: number;
    completionsWithoutStart: number;
    divergentFeedbackHistories: number;
  };
}

function compareProfiles(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  return compareText(left, right);
}

function addTaskToComparison(
  groups: Map<string, ComparisonAccumulator>,
  completion: ReviewPilotCompletionRecord,
  task: ReviewPilotTaskObservation,
  usage?: ReviewUsageIndex,
): void {
  const comparison = taskComparisonKey(task);
  const id = comparisonId(comparison);
  let group = groups.get(id);
  if (!group) {
    group = {
      ...emptyTaskMetrics(),
      ...emptyContext(),
      comparison,
      usage: [],
      assessments: emptyAssessmentMetrics(),
    };
    groups.set(id, group);
  }
  addTaskMetrics(group, task);
  addTaskContext(group, completion, task);
  if (usage) {
    const sample = usage.get(completion.executionId)?.get(task.taskId);
    // Only a provider-confirmed aggregate can cover turns without itemized prices.
    const attempts = task.recovery?.attempts.filter(
      (attempt) => attempt.kind !== "fresh-inspection" || attempt.outcome !== "model-switch-failed",
    );
    const incomplete =
      attempts && !sample?.providerConfirmed && attempts.length !== sample?.pricedAttempts;
    group.usage.push(sample && incomplete ? { ...sample, cost: null } : sample);
  }
}

function compareComparisonGroups(
  left: ComparisonAccumulator,
  right: ComparisonAccumulator,
): number {
  return (
    compareText(left.comparison.modelId, right.comparison.modelId) ||
    compareText(left.comparison.effectiveThinkingLevel, right.comparison.effectiveThinkingLevel) ||
    compareProfiles(left.comparison.profile, right.comparison.profile) ||
    compareText(left.comparison.mode, right.comparison.mode) ||
    compareText(left.comparison.recovery, right.comparison.recovery)
  );
}

function finalizeComparisons(
  groups: ReadonlyMap<string, ComparisonAccumulator>,
  usefulness: ReviewPilotUsefulnessResult,
): ReviewPilotComparisonGroup[] {
  return [...groups.values()].sort(compareComparisonGroups).map((group) => ({
    comparison: group.comparison,
    ...(group.usage.length > 0 && { usage: summarizeUsage(group.usage) }),
    ...finalizeTaskMetrics(group),
    assessments: finalizeAssessmentMetrics(group.assessments),
    usefulness:
      usefulness.byComparison.get(comparisonId(group.comparison)) ?? emptyUsefulnessMetrics(),
    context: comparisonContext(group),
  }));
}

function totalUsage(groups: ReadonlyMap<string, ComparisonAccumulator>, usage?: ReviewUsageIndex) {
  if (!usage) return {};
  return { usage: summarizeUsage([...groups.values()].flatMap((group) => group.usage)) };
}

function summarizeTasks(
  { completions, usage }: CollectionState,
  recovery: RecoveryAccumulator,
  joinedReviews: readonly ReviewPilotJoinedReview[],
  usefulness: ReviewPilotUsefulnessResult,
): ReviewPilotTasksSection {
  const metrics = emptyTaskMetrics();
  const context = emptyContext();
  const assessments = emptyAssessmentMetrics();
  const groups = new Map<string, ComparisonAccumulator>();
  for (const completion of completions.values()) {
    for (const task of completion.tasks) {
      addTaskMetrics(metrics, task);
      addTaskContext(context, completion, task);
      addTaskToComparison(groups, completion, task, usage);
      addRecoveryTask(recovery, completion, task);
    }
  }
  for (const review of joinedReviews) {
    for (const finding of review.findings) {
      const assessment = finding.assessment;
      addFindingAssessment(assessments, assessment);
      if (assessment) addAssessingModel(context, assessment.assessingModelId);
      const group = groups.get(comparisonId(finding.comparison));
      if (!group) continue;
      addFindingAssessment(group.assessments, assessment);
      if (assessment) addAssessingModel(group, assessment.assessingModelId);
    }
  }
  return {
    ...finalizeTaskMetrics(metrics),
    ...totalUsage(groups, usage),
    assessments: finalizeAssessmentMetrics(assessments),
    usefulness: usefulness.total,
    context: comparisonContext(context),
    comparisons: finalizeComparisons(groups, usefulness),
  } satisfies ReviewPilotTasksSection;
}

function summarizeReviews(
  starts: ReadonlyMap<string, ReviewPilotStartRecord>,
  completions: ReadonlyMap<string, ReviewPilotCompletionRecord>,
  usage?: ReviewUsageIndex,
): ReviewPilotReviewSummary {
  const status = { completed: 0, failed: 0, canceled: 0 };
  const durations: number[] = [];
  let missingCompletions = 0;
  for (const completion of completions.values()) {
    status[completion.status]++;
    durations.push(completion.durationMs);
  }
  let excludedUsageTasksWithoutCompletion = 0;
  for (const [executionId, start] of starts) {
    if (completions.has(executionId)) continue;
    missingCompletions++;
    const delivered = usage?.get(executionId);
    if (delivered) {
      excludedUsageTasksWithoutCompletion += start.tasks.filter((task) =>
        delivered.has(task.taskId),
      ).length;
    }
  }
  return {
    starts: starts.size,
    completions: completions.size,
    missingCompletions,
    ...(usage && { excludedUsageTasksWithoutCompletion }),
    status,
    failureRate: rate(status.failed, completions.size),
    runtimeMs: timingSummary(durations),
  };
}

function countCompletionsWithoutStart(
  starts: ReadonlyMap<string, ReviewPilotStartRecord>,
  completions: ReadonlyMap<string, ReviewPilotCompletionRecord>,
): number {
  let count = 0;
  for (const executionId of completions.keys()) {
    if (!starts.has(executionId)) count++;
  }
  return count;
}

function inWindow(startedAt: string, window: ReviewPilotReportWindow): boolean {
  const time = Date.parse(startedAt);
  if (window.since !== undefined && time < window.since) return false;
  if (window.until !== undefined && time >= window.until) return false;
  return true;
}

function storeRecord(
  record: ReviewPilotStartRecord | ReviewPilotCompletionRecord,
  state: CollectionState,
): boolean {
  if (record.kind === "review-start") {
    if (state.starts.has(record.executionId)) {
      state.coverage.duplicatesSkipped++;
      return false;
    }
    state.starts.set(record.executionId, record);
    return true;
  }
  if (state.completions.has(record.executionId)) {
    state.coverage.duplicatesSkipped++;
    return false;
  }
  state.completions.set(record.executionId, record);
  return true;
}

function processPilotEntry(
  entry: unknown,
  window: ReviewPilotReportWindow,
  state: CollectionState,
  location: EntryLocation,
): boolean {
  const pilotEntry = pilotEntryData(entry);
  if (!pilotEntry) {
    const payload = feedbackEntryData(entry);
    const record = payload && parseReviewFeedbackRecord(payload.data);
    if (record) state.feedback.push({ ...location, record });
    return false;
  }
  state.coverage.records++;
  const record = parsePilotRecord(pilotEntry.data);
  if (!record) {
    state.coverage.invalidRecords++;
    return false;
  }
  const selected = inWindow(record.startedAt, window);
  if (!selected) {
    state.coverage.outsideWindow++;
    if (!secondOpinionPilotActive) return false;
    if (record.kind === "review-completion" && !state.outsideCompletions.has(record.executionId))
      state.outsideCompletions.set(record.executionId, record);
  }
  let anchors = state.anchors.get(record.executionId);
  if (!anchors) {
    anchors = [];
    state.anchors.set(record.executionId, anchors);
  }
  anchors.push({ sourceIndex: location.sourceIndex, entryIndex: location.entryIndex });
  return selected && storeRecord(record, state);
}

function collectRecords(
  sessions: readonly (readonly unknown[])[],
  window: ReviewPilotReportWindow,
  state: CollectionState,
): Set<number> {
  const sourcesWithRecords = new Set<number>();
  sessions.forEach((entries, sourceIndex) => {
    entries.forEach((entry, entryIndex) => {
      if (processPilotEntry(entry, window, state, { sourceIndex, entryIndex })) {
        sourcesWithRecords.add(sourceIndex);
      }
    });
  });
  return sourcesWithRecords;
}

/**
 * Analyze saved session entries: validate and deduplicate pilot records by execution identity,
 * filter Reviews by start time, join saved assessments to their Review findings, then build
 * whole-Review, recovery, total task and grouped task metrics.
 */
export function analyzeReviewPilotSessions(
  sessions: readonly (readonly unknown[])[],
  window: ReviewPilotReportWindow,
  usage?: ReviewUsageIndex,
): ReviewPilotSessionAnalysis {
  const state: CollectionState = {
    ...(usage && { usage }),
    starts: new Map(),
    completions: new Map(),
    outsideCompletions: new Map(),
    feedback: [],
    anchors: new Map(),
    coverage: {
      records: 0,
      invalidRecords: 0,
      duplicatesSkipped: 0,
      outsideWindow: 0,
      completionsWithoutStart: 0,
      divergentFeedbackHistories: 0,
    },
  };
  const sourcesWithRecords = collectRecords(sessions, window, state);
  state.coverage.completionsWithoutStart = countCompletionsWithoutStart(
    state.starts,
    state.completions,
  );
  const { reviews: joinedReviews, divergentFeedbackHistories } = joinReviewPilotAssessments({
    completions: state.completions,
    outsideCompletions: state.outsideCompletions,
    feedback: state.feedback,
    anchors: state.anchors,
    sessions,
  });
  state.coverage.divergentFeedbackHistories = divergentFeedbackHistories;
  const usefulness = summarizeReviewPilotUsefulness({
    starts: state.starts,
    completions: state.completions,
    joinedReviews,
  });
  const recovery = emptyRecovery();
  const tasks = summarizeTasks(state, recovery, joinedReviews, usefulness);
  return {
    sessionsWithRecords: sourcesWithRecords.size,
    ...(secondOpinionPilotActive && {
      selection: summarizeSelection({ ...state, joinedReviews, sessions }),
    }),
    coverage: state.coverage,
    reviews: summarizeReviews(state.starts, state.completions, usage),
    recovery: finalizeRecovery(recovery),
    tasks,
    joinedReviews,
  };
}
