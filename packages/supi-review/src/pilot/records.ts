import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { AssessmentResult } from "../assessment.ts";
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

/** Frozen evidence is stored separately so it never counts as a start or completion. */
export const REVIEW_PILOT_FROZEN_ENTRY_TYPE = "supi-review-pilot-frozen";

/** Version of the pilot record schema persisted in custom session entries. */
export const REVIEW_PILOT_RECORD_VERSION = 1;

/** How the caller received the Review result. */
export type ReviewPilotDelivery = "foreground" | "background";

/** One persisted Review pilot observation. */
export type ReviewPilotRecord = ReviewPilotStartRecord | ReviewPilotCompletionRecord;

/** Stable identity of one original Review Task; instructions are never copied. */
export interface ReviewPilotTaskIdentity {
  taskId: string;
  /** Primary model for this task in a mixed-model batch. */
  startingModelId?: string;
  mode: ReviewMode;
  /** Named Review Profile, or null for a custom inline task. */
  profile: string | null;
}

/** Comparison identity, absent on legacy observations. */
interface ReviewPilotParticipant {
  role?: "primary" | "additional";
  workload?: "committed-change" | "working-tree" | "state-only" | "follow-up" | "verification";
  /** Empty means deliberately skipped. Omission does not. */
  selectedSlots?: readonly number[];
  slot?: number;
  /** Requested link, not proof of a match. Null redacts malformed IDs; absent for standalone runs. */
  requestedPrimaryExecutionId?: string | null;
  sessionId?: string;
}

/** Result of checking a requested comparison or persisting its frozen evidence. */
export type PilotLinkStatus = "ok" | "unavailable" | "ineligible" | "mismatch";

/** Committed evidence persisted before reviewer fan-out, separately from the start. */
export interface ReviewPilotFrozenRecord {
  version: typeof REVIEW_PILOT_RECORD_VERSION;
  executionId: string;
  /** Validated link, written only after the committed evidence matches on the owning branch. */
  primaryExecutionId?: string;
  evidence: { fromCommit: string; toCommit: string; diffHash: string };
}

/** Compact observation written when an opted-in Review starts. */
export interface ReviewPilotStartRecord extends ReviewPilotParticipant {
  version: 1;
  kind: "review-start";
  /** A start can request a link but cannot attest to a frozen match. */
  primaryExecutionId?: never;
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

/** How one recovery attempt contributed to a Review Task. */
export type ReviewPilotRecoveryAttemptKind = "fresh-inspection" | "submission-recovery";

/** One recovery attempt retained without prompts, usage or decline text. */
export interface ReviewPilotRecoveryAttemptObservation {
  kind: ReviewPilotRecoveryAttemptKind;
  modelId: string;
  outcome: SubmissionRecoveryAttempt["outcome"];
}

/** Recovery provenance retained without decline text or usage. */
export interface ReviewPilotRecoveryObservation {
  /** Terminal status of the chain; `succeeded` only when a recovery attempt delivered the submission. */
  status: SubmissionRecovery["status"];
  /** Fresh inspection first when it ran, then history-only Submission Recovery turns in order. */
  attempts: ReviewPilotRecoveryAttemptObservation[];
}

/** Derive the terminal recovery status from the last emitted attempt outcome. */
export function recoveryObservationStatus(
  attempts: readonly Pick<ReviewPilotRecoveryAttemptObservation, "outcome">[],
): ReviewPilotRecoveryObservation["status"] {
  const last = attempts.at(-1)?.outcome;
  return last === "submitted" ? "succeeded" : last === "declined" ? "declined" : "exhausted";
}

/** Terminal observation of one Review Task that actually executed. */
export interface ReviewPilotTaskObservation extends ReviewPilotTaskIdentity {
  status: "completed" | "failed" | "canceled" | "timeout";
  /** Elapsed time from task execution start to settlement, including recovery, when both were observed. */
  durationMs?: number;
  /**
   * Resulting model identity: the fallback that took over fresh inspection, otherwise the
   * original Review reviewer model. Submission Recovery never changes it.
   */
  modelId: string;
  requestedThinkingLevel: ReviewThinkingLevel;
  /** Effective level clamped for the resulting model. */
  effectiveThinkingLevel: ModelThinkingLevel;
  /** Present only for completed full assessments. */
  verdict?: TaskVerdict;
  /** Mutually exclusive with verdict; no private scope or reconciliation text. */
  verificationOutcome?: AssessmentResult["outcome"];
  /** Criteria Coverage status only, without its reason text. */
  criteriaCoverage?: CriteriaCoverage["status"];
  findingCounts?: FindingCounts;
  /** Original findings in order, without title, description or location. */
  findings?: ReviewPilotFindingObservation[];
  failureCode?: ChildFailureCode;
  /** Recovery attempts, including earlier attempts on canceled or timed-out tasks. */
  recovery?: ReviewPilotRecoveryObservation;
}

/** Compact observation written once when an opted-in Review settles. */
export interface ReviewPilotCompletionRecord extends ReviewPilotParticipant {
  version: 1;
  kind: "review-completion";
  /** Last check for a requested link. An early "ok" alone does not establish a match. */
  linkStatus?: PilotLinkStatus;
  /** Session creation observed for a single-slot attempt, even if it later timed out. */
  reviewerSessionStarted?: boolean;
  /** Measured second opinions only. Null means no delivery, absence means unmeasured. */
  submissionReminder?: {
    timeoutMs: number;
    remainingMs: number | null;
    /** Diagnostic only: a single Unicode code point is not a verdict or a validation error. */
    singleCharacterSummary?: boolean;
  };
  primaryExecutionId?: ReviewPilotFrozenRecord["primaryExecutionId"];
  evidence?: ReviewPilotFrozenRecord["evidence"];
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
    /** First selected model; mixed batches also record each task’s starting model. */
    modelId: string;
    requestedThinkingLevel: ReviewThinkingLevel;
    /** Effective level of the original Review reviewer model; omitted for pre-execution endings. */
    effectiveThinkingLevel?: ModelThinkingLevel;
  };
  /** Terminal task observations that were observed; empty when no task settled. */
  tasks: ReviewPilotTaskObservation[];
}
