import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ReviewThinkingLevel } from "../thinking.ts";
import type {
  ChildFailureCode,
  CriteriaCoverage,
  DiffStats,
  FindingCounts,
  FindingEffort,
  FindingImpact,
  ReviewMode,
  SubmissionRecovery,
  SubmissionRecoveryAttempt,
  TaskVerdict,
} from "../types.ts";

/** Custom session entry type for compact Review pilot observations. */
export const REVIEW_PILOT_ENTRY_TYPE = "supi-review-pilot";

/** Version of the pilot record schema persisted in custom session entries. */
export const REVIEW_PILOT_RECORD_VERSION = 1;

/** How the caller received the Review result. */
export type ReviewPilotDelivery = "foreground" | "background";

/** One persisted Review pilot observation. */
export type ReviewPilotRecord = ReviewPilotStartRecord | ReviewPilotCompletionRecord;

/** Stable identity of one original Review Task; instructions are never copied. */
export interface ReviewPilotTaskIdentity {
  taskId: string;
  mode: ReviewMode;
  /** Named Review Profile, or null for a custom inline task. */
  profile: string | null;
}

/** Compact observation written when an opted-in Review starts. */
export interface ReviewPilotStartRecord {
  version: 1;
  kind: "review-start";
  /** Stable identity shared by the start, completion and later feedback of this Review. */
  executionId: string;
  /** ISO timestamp of the observed start, before preparation. */
  startedAt: string;
  delivery: ReviewPilotDelivery;
  /** Opaque local project grouping key; never an absolute checkout path. */
  projectKey: string;
  /** Provider/model identity and requested Review Thinking Level of Reviewer Sessions. */
  reviewer: {
    /** Canonical `provider/model-id`. */
    modelId: string;
    requestedThinkingLevel: ReviewThinkingLevel;
  };
  /** Original Review Tasks in caller order. */
  tasks: ReviewPilotTaskIdentity[];
}

/** Compact metadata of one original finding, without text or repository paths. */
export interface ReviewPilotFindingObservation {
  /** Zero-based position in the task's original ordered findings. */
  position: number;
  blocksAcceptance: boolean;
  impact: FindingImpact;
  /** Repair effort of the finding, not the Review Thinking Level. */
  effort: FindingEffort;
  confidence: number;
}

/** Recovery provenance retained without decline text or usage. */
export interface ReviewPilotRecoveryObservation {
  status: SubmissionRecovery["status"];
  attempts: Array<{
    modelId: string;
    outcome: SubmissionRecoveryAttempt["outcome"];
  }>;
}

/** Terminal observation of one Review Task that actually executed. */
export interface ReviewPilotTaskObservation {
  taskId: string;
  mode: ReviewMode;
  profile: string | null;
  status: "completed" | "failed" | "canceled" | "timeout";
  /** Elapsed time from task execution start to settlement, when both were observed. */
  durationMs?: number;
  /** Model that produced the terminal result, after recovery when one ran. */
  modelId: string;
  requestedThinkingLevel: ReviewThinkingLevel;
  effectiveThinkingLevel: ModelThinkingLevel;
  /** Present only for completed tasks; never fabricated for a failure. */
  verdict?: TaskVerdict;
  /** Criteria Coverage status only, without its reason text. */
  criteriaCoverage?: CriteriaCoverage["status"];
  findingCounts?: FindingCounts;
  /** Original findings in order, without title, description or location. */
  findings?: ReviewPilotFindingObservation[];
  failureCode?: ChildFailureCode;
  recovery?: ReviewPilotRecoveryObservation;
}

/** Compact observation written once when an opted-in Review settles. */
export interface ReviewPilotCompletionRecord {
  version: 1;
  kind: "review-completion";
  executionId: string;
  startedAt: string;
  /** ISO timestamp when the terminal observation was written. */
  settledAt: string;
  /** Whole-Review elapsed wall time from observed start through preparation to result availability. */
  durationMs: number;
  delivery: ReviewPilotDelivery;
  /** Same opaque project grouping key as the start record. */
  projectKey: string;
  /**
   * `completed` means task execution settled and each executed task has its own terminal
   * observation; `failed` or `canceled` means task execution did not settle. A completion with
   * observed terminal tasks or a reviewer effective thinking level records interrupted execution;
   * one with empty tasks and no effective level ended before task execution.
   */
  status: "completed" | "failed" | "canceled";
  /** Canonical change size when a change task applies; omitted for state-only Reviews. */
  changeSize?: DiffStats;
  reviewer: {
    modelId: string;
    requestedThinkingLevel: ReviewThinkingLevel;
    /** Present when Reviewer Sessions executed; omitted for pre-execution endings. */
    effectiveThinkingLevel?: ModelThinkingLevel;
  };
  /** Terminal task observations that were observed; empty when no task settled. */
  tasks: ReviewPilotTaskObservation[];
}
