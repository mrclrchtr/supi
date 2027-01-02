import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ReviewMode, SubmissionRecoveryAttempt } from "../types.ts";
import type { ReviewPilotRecoveryAttemptKind, ReviewPilotTaskObservation } from "./records.ts";
import type { summarizeSelection } from "./report-selection.ts";
import type { ReviewUsageSummary } from "./report-usage.ts";

/** Time window of a local Review pilot report; epoch milliseconds, `since` inclusive, `until` exclusive. */
export interface ReviewPilotReportWindow {
  readonly since?: number;
  readonly until?: number;
}

/** Local saved-session source and time window for the read-only baseline report. */
export interface ReviewPilotReportOptions extends ReviewPilotReportWindow {
  /** Directory of local Pi session JSONL files; scanned recursively like Agent Run usage. */
  readonly sessionsDir: string;
}

/** A fraction with its explicit raw counts; `rate` is null when the denominator is zero. */
export interface ReviewPilotRate {
  readonly numerator: number;
  readonly denominator: number;
  readonly rate: number | null;
}

/**
 * Observed duration samples; unobserved durations are excluded, never inferred. Median averages the
 * two middle samples for an even count; P90 is the nearest-rank sample (ceil(0.9 * samples)).
 */
export interface ReviewPilotTimingSummary {
  readonly samples: number;
  readonly medianMs: number | null;
  readonly p90Ms: number | null;
}

/** Terminal status counts of observed completion observations. */
export interface ReviewPilotReviewStatusCounts {
  readonly completed: number;
  readonly failed: number;
  readonly canceled: number;
}

/** Terminal status counts of observed Review Tasks. */
export interface ReviewPilotTaskStatusCounts {
  readonly completed: number;
  readonly failed: number;
  readonly canceled: number;
  readonly timeout: number;
}

/** Outcome partition of observed Review Tasks, separating clean and incomplete work from non-success. */
export interface ReviewPilotTaskOutcomes {
  /** Counts of partial assessments, omitted when none were observed. */
  readonly verification?: Partial<
    Record<NonNullable<ReviewPilotTaskObservation["verificationOutcome"]>, number>
  >;
  /** Completed with complete Criteria Coverage and the `pass` Task Verdict. */
  readonly clean: number;
  /** Completed with complete Criteria Coverage and findings. */
  readonly findings: number;
  /** Completed with incomplete Criteria Coverage. */
  readonly incomplete: number;
  readonly failed: number;
  readonly canceled: number;
  readonly timeout: number;
}

/** Whole-Review metrics, distinct from the per-task breakdowns. */
export interface ReviewPilotReviewSummary {
  readonly starts: number;
  readonly completions: number;
  /** Recorded starts without a completion observation; visible gaps, never inferred failures. */
  readonly missingCompletions: number;
  /** Distinct tasks with delivered usage excluded because their Review lacks a completion record. */
  readonly excludedUsageTasksWithoutCompletion?: number;
  readonly status: ReviewPilotReviewStatusCounts;
  /** Failed completions divided by all observed completions, including canceled ones. */
  readonly failureRate: ReviewPilotRate;
  /** Whole-Review wall time from observed start to result availability. */
  readonly runtimeMs: ReviewPilotTimingSummary;
}

/** Whether a task incurred any recovery attempt; never mixed within one comparison group. */
export type ReviewPilotRecoveryGrouping = "none" | "attempted";

/** Comparison dimensions for grouped task metrics. */
export interface ReviewPilotComparisonKey {
  /** Legacy records have no role. Only second opinions have a configured slot. */
  readonly role?: "primary" | "additional";
  readonly slot?: number;
  /** Resulting model (`provider/model-id`), after a fresh-inspection fallback when one ran. */
  readonly modelId: string;
  readonly effectiveThinkingLevel: ModelThinkingLevel;
  /** Named Review Profile, or null for a custom task. */
  readonly profile: string | null;
  readonly mode: ReviewMode;
  /** Attempted recovery never shares a comparison group with ordinary single-model work. */
  readonly recovery: ReviewPilotRecoveryGrouping;
}

/** Comparison context retained beside group task metrics for interpretation. */
export interface ReviewPilotComparisonContext {
  /** Requested Review Thinking Levels in the group, counted per task. */
  readonly requestedThinkingLevels: Record<string, number>;
  /** Opaque project keys of contributing Reviews, counted once per distinct Review. */
  readonly projects: Record<string, number>;
  /** Deliveries of contributing Reviews, counted once per distinct Review. */
  readonly deliveries: Record<string, number>;
  /** Recorded change sizes of contributing Reviews, summed once per distinct Review. */
  readonly changeSizes: {
    readonly reviews: number;
    readonly files: number;
    readonly additions: number;
    readonly deletions: number;
  };
  /**
   * Assessing Agent models of effective Finding Assessments, counted per assessed finding;
   * `unknown` when the persisted feedback record carried no assessing model.
   */
  readonly assessingModels: Record<string, number>;
}

/**
 * Per-finding confirmation counts and rates in one scope. Missing assessments stay distinct from
 * every Agent judgment, and zero denominators yield an unavailable rate.
 */
export interface ReviewPilotFindingAssessmentMetrics {
  /** Reported original findings of completed tasks in scope. */
  readonly reported: number;
  readonly confirmed: number;
  readonly refuted: number;
  readonly uncertain: number;
  readonly unverified: number;
  /** Prior assessments reused at delivery without a subsequent explicit judgment. Omitted if zero. */
  readonly reused?: number;
  /** Reported findings without either an explicit assessment or reuse. */
  readonly missing: number;
  /** Findings with a recorded assessment divided by reported findings. */
  readonly coverage: ReviewPilotRate;
  /** Confirmed plus refuted findings divided by reported findings. */
  readonly decisiveCoverage: ReviewPilotRate;
  /** Parent confirmation rate: confirmed divided by confirmed plus refuted findings. */
  readonly confirmationRate: ReviewPilotRate;
}

/** Reviews excluded from the per-Review yield denominator, counted once in the first reason. */
export interface ReviewPilotExcludedReviews {
  /** Recorded starts without a completion observation. */
  readonly missingCompletion: number;
  /** Completion status, task status, Criteria Coverage or finding results incomplete. */
  readonly incompleteResults: number;
  /** Complete results with findings but no recorded Finding Assessment for any finding. */
  readonly unassessed: number;
  /** Complete results where some findings are assessed and at least one finding has no assessment. */
  readonly partiallyAssessed: number;
  /**
   * Complete results where every finding is assessed, but at least one usefulness is unknown:
   * uncertain or unverified correctness, or confirmed with unknown relevance.
   */
  readonly unknownUsefulness: number;
}

/**
 * Observed distinct relevant problems and per-Review yield in one scope. Only complete Reviews with
 * known usefulness for every finding contribute, including clean complete Reviews with zero hits.
 */
export interface ReviewPilotUsefulnessMetrics {
  /**
   * Confirmed, currently relevant problems, counted once per linked duplicate group per Review;
   * a duplicate group shared across comparison groups counts in each one holding a useful finding.
   */
  readonly hits: number;
  /** Eligible Reviews in scope, including clean complete Reviews; the yield denominator. */
  readonly reviews: number;
  /** Observed relevant hits per eligible Review; unavailable when no Review is eligible. */
  readonly perReviewYield: ReviewPilotRate;
}

/** Whole-report usefulness with the Reviews excluded from the per-Review yield denominator. */
export interface ReviewPilotUsefulnessSummary extends ReviewPilotUsefulnessMetrics {
  readonly excludedReviews: ReviewPilotExcludedReviews;
}

/** Task metrics across groups and within one comparison group. */
export interface ReviewPilotTaskMetrics {
  /** Delivered reviewer usage per observed task, including failures and timeouts. */
  readonly usage?: ReviewUsageSummary;
  readonly total: number;
  readonly status: ReviewPilotTaskStatusCounts;
  readonly outcomes: ReviewPilotTaskOutcomes;
  /** Failed tasks divided by all observed tasks, including canceled and timed-out ones. */
  readonly failureRate: ReviewPilotRate;
  /** Observed task execution times; missing durations are excluded, never inferred. */
  readonly runtimeMs: ReviewPilotTimingSummary;
}

/**
 * One group of comparable Review Tasks and its retained context. Recovery provenance and Finding
 * Assessments extend these metrics and the retained context; they do not replace the group shape.
 */
export interface ReviewPilotComparisonGroup extends ReviewPilotTaskMetrics {
  readonly comparison: ReviewPilotComparisonKey;
  readonly assessments: ReviewPilotFindingAssessmentMetrics;
  readonly usefulness: ReviewPilotUsefulnessMetrics;
  readonly context: ReviewPilotComparisonContext;
}

/** One recovery attempt role, model and outcome, counted per attempt, never as a task. */
export interface ReviewPilotRecoveryAttemptCount {
  readonly kind: ReviewPilotRecoveryAttemptKind;
  readonly modelId: string;
  readonly outcome: SubmissionRecoveryAttempt["outcome"];
  readonly attempts: number;
}

/** Recovery attribution to one starting Reviewer model, with attempted-task outcome and timing. */
export interface ReviewPilotRecoveryStartingModel {
  /** Starting Reviewer model (`provider/model-id`); recovery incidence is attributed to it. */
  readonly modelId: string;
  /** Observed tasks started by this model; the incidence denominator. */
  readonly tasks: number;
  /** Tasks with at least one recovery attempt, counted once per task; the incidence numerator. */
  readonly attempted: number;
  readonly incidence: ReviewPilotRate;
  /** Outcomes of attempted-recovery tasks, counted once per task. */
  readonly outcomes: ReviewPilotTaskOutcomes;
  /** Observed execution times of attempted-recovery tasks, including recovery once. */
  readonly runtimeMs: ReviewPilotTimingSummary;
  /** Attempts by kind, model and outcome; attempts are not tasks. */
  readonly attempts: ReviewPilotRecoveryAttemptCount[];
}

/** Recovery incidence across all tasks and by starting Reviewer model. */
export interface ReviewPilotRecoverySummary {
  readonly tasks: number;
  readonly attempted: number;
  readonly incidence: ReviewPilotRate;
  /** Outcomes of attempted-recovery tasks, counted once per task. */
  readonly outcomes: ReviewPilotTaskOutcomes;
  /** Observed execution times of attempted-recovery tasks, including recovery once. */
  readonly runtimeMs: ReviewPilotTimingSummary;
  readonly byStartingModel: ReviewPilotRecoveryStartingModel[];
}

/** Task metrics across all groups plus assessment, usefulness and comparison groups. */
export interface ReviewPilotTasksSection extends ReviewPilotTaskMetrics {
  readonly assessments: ReviewPilotFindingAssessmentMetrics;
  readonly usefulness: ReviewPilotUsefulnessSummary;
  /** Comparison context of all contributing tasks, each Review counted once. */
  readonly context: ReviewPilotComparisonContext;
  readonly comparisons: ReviewPilotComparisonGroup[];
}

/** Coverage of the scanned local session source. */
export interface ReviewPilotReportCoverage {
  /** Pilot records encountered in scanned session files, including invalid and excluded ones. */
  readonly records: number;
  readonly invalidRecords: number;
  readonly duplicatesSkipped: number;
  readonly outsideWindow: number;
  /** Completion observations without a recorded start observation. */
  readonly completionsWithoutStart: number;
  /**
   * Connected groups of cross-linked Reviews (or single unlinked Reviews) with multiple histories after
   * copies collapse. One history is selected deterministically among those with a valid assessment
   * (longest, then latest tip `recordedAt`, then canonical key); sibling judgments are never merged.
   */
  readonly divergentFeedbackHistories: number;
}

/** Coverage of the scanned local session files. */
export interface ReviewPilotSessionCoverage {
  /**
   * Number of `.jsonl` session files found under the session directory, including files without
   * records.
   */
  readonly scanned: number;
  /**
   * Number of scanned files that contributed at least one counted pilot record to the report. A
   * file whose pilot entries are all invalid, outside the time window, or duplicates does not count.
   */
  readonly withRecords: number;
}

/**
 * Read-only aggregate baseline report over saved local Review pilot observations. Whole-Review
 * metrics stay separate from task metrics; comparison groups carry the task breakdown and context.
 */
export interface ReviewPilotReport {
  readonly scope: { readonly since: string | null; readonly until: string | null };
  readonly sessions: ReviewPilotSessionCoverage;
  /** Distinct opportunities, recorded decisions and observed second opinions. */
  readonly selection: ReturnType<typeof summarizeSelection>;
  readonly coverage: ReviewPilotReportCoverage;
  readonly reviews: ReviewPilotReviewSummary;
  readonly recovery: ReviewPilotRecoverySummary;
  readonly tasks: ReviewPilotTasksSection;
  /** Fixed observational limits: no recall, objective accuracy or controlled comparison. */
  readonly limits: readonly string[];
}
