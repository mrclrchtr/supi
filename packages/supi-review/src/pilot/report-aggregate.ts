import type { ReviewPilotCompletionRecord, ReviewPilotTaskObservation } from "./records.ts";
import type {
  ReviewPilotComparisonKey,
  ReviewPilotRate,
  ReviewPilotRecoveryGrouping,
  ReviewPilotTaskMetrics,
  ReviewPilotTaskOutcomes,
  ReviewPilotTimingSummary,
} from "./report-types.ts";

/** Mutable task metric counters shared by aggregate and recovery sections. */
export interface TaskMetricsAccumulator {
  total: number;
  completed: number;
  failed: number;
  canceled: number;
  timeout: number;
  verification?: ReviewPilotTaskOutcomes["verification"];
  clean: number;
  findings: number;
  incomplete: number;
  durations: number[];
}

/** Create zeroed task metric counters. */
export function emptyTaskMetrics(): TaskMetricsAccumulator {
  return {
    total: 0,
    completed: 0,
    failed: 0,
    canceled: 0,
    timeout: 0,
    clean: 0,
    findings: 0,
    incomplete: 0,
    durations: [],
  };
}

/** Build a raw-count rate with an unavailable rate for a zero denominator. */
export function rate(numerator: number, denominator: number): ReviewPilotRate {
  return { numerator, denominator, rate: denominator === 0 ? null : numerator / denominator };
}

/** Summarize observed durations without inferring missing samples. */
export function timingSummary(durations: readonly number[]): ReviewPilotTimingSummary {
  const samples = durations.length;
  if (samples === 0) return { samples: 0, medianMs: null, p90Ms: null };
  const sorted = [...durations].sort((a, b) => a - b);
  const middle = Math.floor(samples / 2);
  const medianMs = samples % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const p90Index = Math.min(samples - 1, Math.ceil(samples * 0.9) - 1);
  return { samples, medianMs, p90Ms: sorted[p90Index] };
}

/** Convert accumulated counters into the report's task metrics shape. */
export function finalizeTaskMetrics(metrics: TaskMetricsAccumulator): ReviewPilotTaskMetrics {
  return {
    total: metrics.total,
    status: {
      completed: metrics.completed,
      failed: metrics.failed,
      canceled: metrics.canceled,
      timeout: metrics.timeout,
    },
    outcomes: {
      ...(metrics.verification ? { verification: metrics.verification } : {}),
      clean: metrics.clean,
      findings: metrics.findings,
      incomplete: metrics.incomplete,
      failed: metrics.failed,
      canceled: metrics.canceled,
      timeout: metrics.timeout,
    },
    failureRate: rate(metrics.failed, metrics.total),
    runtimeMs: timingSummary(metrics.durations),
  };
}

/** Add one observed task to accumulated counts and observed durations. */
export function addTaskMetrics(
  metrics: TaskMetricsAccumulator,
  task: ReviewPilotTaskObservation,
): void {
  metrics.total++;
  if (typeof task.durationMs === "number") metrics.durations.push(task.durationMs);
  switch (task.status) {
    case "completed":
      metrics.completed++;
      if (task.verificationOutcome) {
        metrics.verification ??= {};
        const counts = metrics.verification;
        counts[task.verificationOutcome] = (counts[task.verificationOutcome] ?? 0) + 1;
      } else if (task.criteriaCoverage === "incomplete" || task.verdict === "incomplete") {
        metrics.incomplete++;
      } else if (task.verdict === "pass") {
        metrics.clean++;
      } else {
        metrics.findings++;
      }
      break;
    case "failed":
      metrics.failed++;
      break;
    case "canceled":
      metrics.canceled++;
      break;
    case "timeout":
      metrics.timeout++;
      break;
  }
}

/** Lexicographic comparison for deterministic report ordering. */
export function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Recovery grouping of one observed task; attempted recovery never shares a group. */
function recoveryGrouping(task: ReviewPilotTaskObservation): ReviewPilotRecoveryGrouping {
  return task.recovery ? "attempted" : "none";
}

/** Keep identical model settings separate across the primary Review and each extra slot. */
export function taskComparisonKey(
  task: ReviewPilotTaskObservation,
  participant: Pick<ReviewPilotCompletionRecord, "role" | "slot">,
): ReviewPilotComparisonKey {
  return {
    ...(participant.role && { role: participant.role }),
    ...(participant.role === "additional" && { slot: participant.slot }),
    modelId: task.modelId,
    effectiveThinkingLevel: task.effectiveThinkingLevel,
    profile: task.profile,
    mode: task.mode,
    recovery: recoveryGrouping(task),
  };
}

/** Stable map key for one comparison key. */
export function comparisonId(key: ReviewPilotComparisonKey): string {
  return JSON.stringify([
    key.role,
    key.slot,
    key.modelId,
    key.effectiveThinkingLevel,
    key.profile,
    key.mode,
    key.recovery,
  ]);
}
