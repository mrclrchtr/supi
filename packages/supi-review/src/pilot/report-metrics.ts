import type {
  ReviewPilotCompletionRecord,
  ReviewPilotStartRecord,
  ReviewPilotTaskObservation,
} from "./records.ts";
import {
  addTaskMetrics,
  compareText,
  emptyTaskMetrics,
  finalizeTaskMetrics,
  rate,
  type TaskMetricsAccumulator,
  timingSummary,
} from "./report-aggregate.ts";
import { parsePilotRecord, pilotEntryData } from "./report-records.ts";
import {
  addRecoveryTask,
  emptyRecovery,
  finalizeRecovery,
  type RecoveryAccumulator,
} from "./report-recovery.ts";
import type {
  ReviewPilotComparisonContext,
  ReviewPilotComparisonGroup,
  ReviewPilotComparisonKey,
  ReviewPilotRecoveryGrouping,
  ReviewPilotRecoverySummary,
  ReviewPilotReportCoverage,
  ReviewPilotReportWindow,
  ReviewPilotReviewSummary,
  ReviewPilotTasksSection,
} from "./report-types.ts";

interface ComparisonAccumulator extends TaskMetricsAccumulator {
  comparison: ReviewPilotComparisonKey;
  reviews: Set<string>;
  requestedThinkingLevels: Map<string, number>;
  projects: Map<string, number>;
  deliveries: Map<string, number>;
  changeSizes: { reviews: number; files: number; additions: number; deletions: number };
}

/** Aggregate result of analyzing saved pilot sessions. */
export interface ReviewPilotSessionAnalysis {
  readonly sessionsWithRecords: number;
  readonly coverage: ReviewPilotReportCoverage;
  readonly reviews: ReviewPilotReviewSummary;
  readonly recovery: ReviewPilotRecoverySummary;
  readonly tasks: ReviewPilotTasksSection;
}

interface CollectionState {
  readonly starts: Map<string, ReviewPilotStartRecord>;
  readonly completions: Map<string, ReviewPilotCompletionRecord>;
  readonly coverage: {
    records: number;
    invalidRecords: number;
    duplicatesSkipped: number;
    outsideWindow: number;
    completionsWithoutStart: number;
  };
}

function increment(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function sortedCounts(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

function recoveryGrouping(task: ReviewPilotTaskObservation): ReviewPilotRecoveryGrouping {
  return task.recovery ? "attempted" : "none";
}

function comparisonKey(task: ReviewPilotTaskObservation): ReviewPilotComparisonKey {
  return {
    modelId: task.modelId,
    effectiveThinkingLevel: task.effectiveThinkingLevel,
    profile: task.profile,
    mode: task.mode,
    recovery: recoveryGrouping(task),
  };
}

function comparisonId(key: ReviewPilotComparisonKey): string {
  return JSON.stringify([
    key.modelId,
    key.effectiveThinkingLevel,
    key.profile,
    key.mode,
    key.recovery,
  ]);
}

function compareProfiles(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  return compareText(left, right);
}

function recordCompletionContext(
  group: ComparisonAccumulator,
  completion: ReviewPilotCompletionRecord,
): void {
  if (group.reviews.has(completion.executionId)) return;
  group.reviews.add(completion.executionId);
  increment(group.projects, completion.projectKey);
  increment(group.deliveries, completion.delivery);
  if (!completion.changeSize) return;
  group.changeSizes.reviews++;
  group.changeSizes.files += completion.changeSize.files;
  group.changeSizes.additions += completion.changeSize.additions;
  group.changeSizes.deletions += completion.changeSize.deletions;
}

function addTaskToComparison(
  groups: Map<string, ComparisonAccumulator>,
  completion: ReviewPilotCompletionRecord,
  task: ReviewPilotTaskObservation,
): void {
  const comparison = comparisonKey(task);
  const id = comparisonId(comparison);
  let group = groups.get(id);
  if (!group) {
    group = {
      ...emptyTaskMetrics(),
      comparison,
      reviews: new Set(),
      requestedThinkingLevels: new Map(),
      projects: new Map(),
      deliveries: new Map(),
      changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
    };
    groups.set(id, group);
  }
  addTaskMetrics(group, task);
  increment(group.requestedThinkingLevels, task.requestedThinkingLevel);
  recordCompletionContext(group, completion);
}

function comparisonContext(group: ComparisonAccumulator): ReviewPilotComparisonContext {
  return {
    requestedThinkingLevels: sortedCounts(group.requestedThinkingLevels),
    projects: sortedCounts(group.projects),
    deliveries: sortedCounts(group.deliveries),
    changeSizes: { ...group.changeSizes },
  };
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
): ReviewPilotComparisonGroup[] {
  return [...groups.values()].sort(compareComparisonGroups).map((group) => ({
    comparison: group.comparison,
    ...finalizeTaskMetrics(group),
    context: comparisonContext(group),
  }));
}

function summarizeTasks(
  completions: ReadonlyMap<string, ReviewPilotCompletionRecord>,
  recovery: RecoveryAccumulator,
) {
  const metrics = emptyTaskMetrics();
  const groups = new Map<string, ComparisonAccumulator>();
  for (const completion of completions.values()) {
    for (const task of completion.tasks) {
      addTaskMetrics(metrics, task);
      addTaskToComparison(groups, completion, task);
      addRecoveryTask(recovery, completion, task);
    }
  }
  return {
    ...finalizeTaskMetrics(metrics),
    comparisons: finalizeComparisons(groups),
  } satisfies ReviewPilotTasksSection;
}

function summarizeReviews(
  starts: ReadonlyMap<string, ReviewPilotStartRecord>,
  completions: ReadonlyMap<string, ReviewPilotCompletionRecord>,
): ReviewPilotReviewSummary {
  const status = { completed: 0, failed: 0, canceled: 0 };
  const durations: number[] = [];
  let missingCompletions = 0;
  for (const completion of completions.values()) {
    status[completion.status]++;
    durations.push(completion.durationMs);
  }
  for (const executionId of starts.keys()) {
    if (!completions.has(executionId)) missingCompletions++;
  }
  return {
    starts: starts.size,
    completions: completions.size,
    missingCompletions,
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
): boolean {
  const pilotEntry = pilotEntryData(entry);
  if (!pilotEntry) return false;
  state.coverage.records++;
  const record = parsePilotRecord(pilotEntry.data);
  if (!record) {
    state.coverage.invalidRecords++;
    return false;
  }
  if (!inWindow(record.startedAt, window)) {
    state.coverage.outsideWindow++;
    return false;
  }
  return storeRecord(record, state);
}

function collectRecords(
  sessions: readonly (readonly unknown[])[],
  window: ReviewPilotReportWindow,
  state: CollectionState,
): Set<number> {
  const sourcesWithRecords = new Set<number>();
  sessions.forEach((entries, sourceIndex) => {
    for (const entry of entries) {
      if (processPilotEntry(entry, window, state)) sourcesWithRecords.add(sourceIndex);
    }
  });
  return sourcesWithRecords;
}

/**
 * Analyze saved session entries: validate and deduplicate pilot records by execution identity,
 * filter Reviews by start time, then build whole-Review metrics and grouped task metrics.
 */
export function analyzeReviewPilotSessions(
  sessions: readonly (readonly unknown[])[],
  window: ReviewPilotReportWindow,
): ReviewPilotSessionAnalysis {
  const state: CollectionState = {
    starts: new Map(),
    completions: new Map(),
    coverage: {
      records: 0,
      invalidRecords: 0,
      duplicatesSkipped: 0,
      outsideWindow: 0,
      completionsWithoutStart: 0,
    },
  };
  const sourcesWithRecords = collectRecords(sessions, window, state);
  state.coverage.completionsWithoutStart = countCompletionsWithoutStart(
    state.starts,
    state.completions,
  );
  const recovery = emptyRecovery();
  const tasks = summarizeTasks(state.completions, recovery);
  return {
    sessionsWithRecords: sourcesWithRecords.size,
    coverage: state.coverage,
    reviews: summarizeReviews(state.starts, state.completions),
    recovery: finalizeRecovery(recovery),
    tasks,
  };
}
