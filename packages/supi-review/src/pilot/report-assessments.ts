import type { DuplicateTarget, FindingCorrectness, FindingRelevance } from "../feedback/records.ts";
import type { ReviewPilotCompletionRecord } from "./records.ts";
import { rate } from "./report-aggregate.ts";
import type {
  ReviewPilotComparisonKey,
  ReviewPilotFindingAssessmentMetrics,
} from "./report-types.ts";

/** One effective Finding Assessment joined to its original finding from saved history. */
export interface ReviewPilotJoinedAssessment {
  readonly correctness: FindingCorrectness;
  readonly relevance: FindingRelevance;
  /** Validated duplicate. Only cross-Review targets retain an execution ID. */
  readonly duplicateOf?: DuplicateTarget;
  /** Canonical `provider/model-id` of the assessing Agent, when the record carried it. */
  readonly assessingModelId?: string;
}

/** One original finding with its effective joined assessment, or none when unassessed. */
export interface ReviewPilotJoinedFinding {
  readonly taskId: string;
  readonly findingPosition: number;
  /** Comparison key of the task that reported the finding. */
  readonly comparison: ReviewPilotComparisonKey;
  /** Opaque cause identity across the selected comparison history, never serialized. */
  readonly causeKey?: string;
  readonly assessment?: ReviewPilotJoinedAssessment;
  /** Reuse is not a new judgment by the containing Agent. */
  readonly reused?: boolean;
}

/**
 * One selected Review with its joined findings and completion observation. Internal handoff for
 * downstream usefulness and yield metrics; never serialized into the aggregate report.
 */
export interface ReviewPilotJoinedReview {
  readonly executionId: string;
  readonly completion: ReviewPilotCompletionRecord;
  readonly findings: readonly ReviewPilotJoinedFinding[];
}

/** Mutable per-finding assessment counters shared by report totals and comparison groups. */
export interface AssessmentMetricsAccumulator {
  reported: number;
  confirmed: number;
  refuted: number;
  uncertain: number;
  unverified: number;
  reused: number;
  missing: number;
}

/** Create zeroed per-finding assessment counters. */
export function emptyAssessmentMetrics(): AssessmentMetricsAccumulator {
  return {
    reported: 0,
    confirmed: 0,
    refuted: 0,
    uncertain: 0,
    unverified: 0,
    reused: 0,
    missing: 0,
  };
}

/** Count one reported finding and its effective assessment, if any. */
export function addFindingAssessment(
  metrics: AssessmentMetricsAccumulator,
  { assessment, reused }: ReviewPilotJoinedFinding,
): void {
  metrics.reported++;
  if (!assessment) {
    metrics[reused ? "reused" : "missing"]++;
    return;
  }
  metrics[assessment.correctness]++;
}

/** Convert accumulated per-finding counters into the report metrics shape. */
export function finalizeAssessmentMetrics(
  metrics: AssessmentMetricsAccumulator,
): ReviewPilotFindingAssessmentMetrics {
  const assessed = metrics.confirmed + metrics.refuted + metrics.uncertain + metrics.unverified;
  return {
    reported: metrics.reported,
    confirmed: metrics.confirmed,
    refuted: metrics.refuted,
    uncertain: metrics.uncertain,
    unverified: metrics.unverified,
    ...(metrics.reused && { reused: metrics.reused }),
    missing: metrics.missing,
    coverage: rate(assessed, metrics.reported),
    decisiveCoverage: rate(metrics.confirmed + metrics.refuted, metrics.reported),
    confirmationRate: rate(metrics.confirmed, metrics.confirmed + metrics.refuted),
  };
}
