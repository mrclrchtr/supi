import type { ReviewPilotCompletionRecord, ReviewPilotTaskObservation } from "./records.ts";
import {
  addTaskMetrics,
  compareText,
  emptyTaskMetrics,
  finalizeTaskMetrics,
  rate,
  type TaskMetricsAccumulator,
} from "./report-aggregate.ts";
import type {
  ReviewPilotRecoveryAttemptCount,
  ReviewPilotRecoveryStartingModel,
  ReviewPilotRecoverySummary,
} from "./report-types.ts";

interface RecoveryModelAccumulator {
  modelId: string;
  tasks: number;
  attempted: number;
  attemptedMetrics: TaskMetricsAccumulator;
  attempts: Map<string, ReviewPilotRecoveryAttemptCount>;
}

/** Mutable recovery attribution collected across observed completion records. */
export interface RecoveryAccumulator {
  tasks: number;
  attempted: number;
  attemptedMetrics: TaskMetricsAccumulator;
  byStartingModel: Map<string, RecoveryModelAccumulator>;
}

/** Create empty recovery attribution state. */
export function emptyRecovery(): RecoveryAccumulator {
  return {
    tasks: 0,
    attempted: 0,
    attemptedMetrics: emptyTaskMetrics(),
    byStartingModel: new Map(),
  };
}

function recoveryAttemptKey(attempt: { kind: string; modelId: string; outcome: string }): string {
  return JSON.stringify([attempt.kind, attempt.modelId, attempt.outcome]);
}

/** Count one observed task once for recovery incidence and retain its attempt provenance. */
export function addRecoveryTask(
  recovery: RecoveryAccumulator,
  completion: ReviewPilotCompletionRecord,
  task: ReviewPilotTaskObservation,
): void {
  const startingModelId = task.startingModelId ?? completion.reviewer.modelId;
  let model = recovery.byStartingModel.get(startingModelId);
  if (!model) {
    model = {
      modelId: startingModelId,
      tasks: 0,
      attempted: 0,
      attemptedMetrics: emptyTaskMetrics(),
      attempts: new Map(),
    };
    recovery.byStartingModel.set(startingModelId, model);
  }
  recovery.tasks++;
  model.tasks++;
  if (!task.recovery) return;
  recovery.attempted++;
  model.attempted++;
  addTaskMetrics(recovery.attemptedMetrics, task);
  addTaskMetrics(model.attemptedMetrics, task);
  for (const attempt of task.recovery.attempts) {
    const key = recoveryAttemptKey(attempt);
    model.attempts.set(key, {
      kind: attempt.kind,
      modelId: attempt.modelId,
      outcome: attempt.outcome,
      attempts: (model.attempts.get(key)?.attempts ?? 0) + 1,
    });
  }
}

function compareAttemptCounts(
  left: ReviewPilotRecoveryAttemptCount,
  right: ReviewPilotRecoveryAttemptCount,
): number {
  return (
    compareText(left.kind, right.kind) ||
    compareText(left.modelId, right.modelId) ||
    compareText(left.outcome, right.outcome)
  );
}

function finalizeRecoveryModel(model: RecoveryModelAccumulator): ReviewPilotRecoveryStartingModel {
  const metrics = finalizeTaskMetrics(model.attemptedMetrics);
  return {
    modelId: model.modelId,
    tasks: model.tasks,
    attempted: model.attempted,
    incidence: rate(model.attempted, model.tasks),
    outcomes: metrics.outcomes,
    runtimeMs: metrics.runtimeMs,
    attempts: [...model.attempts.values()].sort(compareAttemptCounts),
  };
}

/** Build recovery incidence, attempted-task outcomes/runtime and attempt counts by starting model. */
export function finalizeRecovery(recovery: RecoveryAccumulator): ReviewPilotRecoverySummary {
  const metrics = finalizeTaskMetrics(recovery.attemptedMetrics);
  return {
    tasks: recovery.tasks,
    attempted: recovery.attempted,
    incidence: rate(recovery.attempted, recovery.tasks),
    outcomes: metrics.outcomes,
    runtimeMs: metrics.runtimeMs,
    byStartingModel: [...recovery.byStartingModel.values()]
      .sort((left, right) => compareText(left.modelId, right.modelId))
      .map(finalizeRecoveryModel),
  };
}
