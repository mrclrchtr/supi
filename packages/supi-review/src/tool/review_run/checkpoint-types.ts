import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { AgentRunContext } from "@mrclrchtr/supi-agent-runtime/api";
import type { AcceptedLimitation, AssessmentResult } from "../../assessment.ts";
import type { ReviewCriteriaIdentity } from "../../criteria-types.ts";
import type {
  ReviewFindingReconciliation,
  ReviewObligation,
  ReviewPredecessorFinding,
} from "../../reconciliation-types.ts";
import type { ReviewThinkingLevel } from "../../thinking.ts";
import type {
  CriteriaCoverage,
  ResolvedReviewTarget,
  ReviewFinding,
  ReviewInspectionResume,
  ReviewScope,
  ReviewTargetSpec,
  ReviewTask,
  ReviewTaskResult,
  TaskVerdict,
} from "../../types.ts";
import type { VerificationSubmission } from "./verification-submission.ts";

/** Durable original assignment retained across Review Follow-ups. */
export interface ReviewTaskAssignment {
  readonly task: ReviewTask;
  readonly sharedContext?: string;
  readonly scope: ReviewScope;
  readonly repositoryRoot: string;
  readonly requestedTarget: ReviewTargetSpec;
  readonly resolvedTarget: ResolvedReviewTarget;
  /** SHA-256 digest of the resolved task criteria and repository instruction files. */
  readonly criteriaDigest: string;
}

/** Result fields retained from a completed Review Task for later reconciliation. */
export type ReviewCheckpointResult = {
  readonly summary: string;
  readonly findings: ReviewFinding[];
  readonly criteriaCoverage: CriteriaCoverage;
  /** Stable finding references parallel to findings, independent of path and line. */
  readonly findingReferences: string[];
  /** First finding reference number available to the next follow-up after this round. */
  readonly nextFindingNumber: number;
  /** Binding carry-forward, independent of tentative closures in an escalation. */
  readonly obligations: ReviewObligation[];
  /** Closed, authorized history, never an open reconciliation target. */
  readonly accepted?: readonly AcceptedLimitation[];
} & (
  | {
      readonly assessment?: "full";
      readonly reopened?: VerificationSubmission["reopened"];
      readonly verdict: TaskVerdict;
      readonly reconciliation?: ReviewFindingReconciliation[];
    }
  | (Extract<AssessmentResult, { assessment: "verification" }> &
      Pick<VerificationSubmission, "reopened">)
);

/** Frozen evidence for one round, independent of the original assignment. */
export interface ReviewedSnapshot {
  readonly target: ResolvedReviewTarget;
  readonly diffHash: string;
  /** Tree produced by a checked single-commit replay, only on the base transition. */
  readonly replayTree?: string;
  /** Equality at freeze time only. Check commit availability again before reconstruction. */
  readonly matchesCommit: boolean;
}

/**
 * Saved Reviewer Session context and durable assignment for one completed Review Task.
 * Stored only in parent tool-result details, never in model-facing result content.
 */
export interface ReviewCheckpoint {
  readonly version: 2 | 3 | 4;
  /** Absent on legacy checkpoints; never infer a follow-up snapshot from its assignment. */
  readonly round?: ReviewedSnapshot & { readonly lastFullCheckpointId: string };
  readonly checkpointId: string;
  readonly conversationId: string;
  readonly taskId: string;
  readonly parentCheckpointId: string | null;
  readonly entries: readonly SessionEntry[];
  readonly leafId: string | null;
  readonly runStatus: "completed";
  readonly assignment: ReviewTaskAssignment;
  /** Durable identity of the Review Criteria resolved for this checkpoint. */
  readonly criteriaIdentity: ReviewCriteriaIdentity;
  readonly result: ReviewCheckpointResult;
}

/** Follow-up state passed to one Review Task's Reviewer Session. */
export interface ReviewTaskContinuation {
  /** Latest validated round on the active branch. */
  readonly predecessor: ReviewCheckpoint;
  /** Only verify selects a partial assessment. Absence means full reassessment. */
  readonly verification?: {
    readonly dispositions?: readonly {
      readonly ref: string;
      readonly status: "fixed" | "accepted";
      readonly reason: string;
    }[];
  };
  readonly conversationId: string;
  readonly parentCheckpointId: string;
  readonly baseContext: AgentRunContext;
  readonly assignment: ReviewTaskAssignment;
  /** Direct predecessor findings and carried obligations that require reconciliation. */
  readonly reconciliationTargets: readonly ReviewPredecessorFinding[];
  /** Durable criteria identity of the direct predecessor checkpoint. */
  readonly criteriaIdentity: ReviewCriteriaIdentity;
  /** First finding reference number allocated to the next round of this task. */
  readonly nextFindingNumber: number;
}

/** Pinned reviewer and comparison identity. Only the time budget can follow current settings. */
export interface SavedSecondOpinion {
  readonly slot: number;
  readonly primaryExecutionId?: string;
  readonly model: string;
  readonly thinkingLevel: ReviewThinkingLevel;
  readonly effectiveThinkingLevel: ReviewTaskResult["effectiveThinkingLevel"];
  readonly timeoutMs: number;
}

/** Private inspection delta over the last completed round, never itself a checkpoint. */
export interface ReviewInterruption {
  /** Derived from the original delivery on the active branch, not part of the hashed record. */
  readonly originalExecutionId?: string;
  readonly secondOpinion?: SavedSecondOpinion;
  readonly version: 1;
  readonly resumeId: string;
  readonly conversationId: string;
  readonly parentCheckpointId: string | null;
  readonly assignment: ReviewTaskAssignment;
  readonly verification?: ReviewTaskContinuation["verification"];
  readonly snapshot: ReviewedSnapshot;
  readonly criteriaDigest: string;
  readonly inspection: ReviewInspectionResume;
}

/** Workflow state of a Review Follow-up; never serialized in results. */
export interface ReviewRunContinuation {
  /** Only a validated followUpId can initiate a verification on a new base. */
  readonly batchVerification?: boolean;
  readonly resume?: ReviewInterruption;
  readonly tasks: ReadonlyMap<string, ReviewTaskContinuation>;
  readonly repositoryRoot: string;
}

/** Facts captured while preparing a Review for checkpoint assembly. */
export interface ReviewPreparedCapture {
  readonly repositoryRoot: string;
  readonly requestedTarget: ReviewTargetSpec;
  readonly snapshot: ReviewedSnapshot;
  readonly criteriaDigests: ReadonlyMap<string, string>;
  readonly criteriaIdentities: ReadonlyMap<string, ReviewCriteriaIdentity>;
}

/** Private sink for the finalized context and any recoverable inspection. */
export type ReviewContextCapture = (
  taskId: string,
  context: AgentRunContext | undefined,
  interruption?: ReviewInspectionResume,
) => void;

/** Private capture sink; never part of model-facing data or stored result details. */
export interface ReviewRunCapture {
  secondOpinion?: SavedSecondOpinion;
  prepared?: ReviewPreparedCapture;
  interruptions?: Map<string, ReviewInspectionResume>;
  taskContexts?: Map<string, AgentRunContext | undefined>;
}

/** Plan for attaching one task's stored checkpoint to its completed result. */
export interface ReviewCheckpointPlan {
  /** Supplies the last full identity and carried state on continuation. */
  readonly predecessor?: ReviewCheckpoint;
  readonly taskId: string;
  readonly conversationId: string;
  readonly parentCheckpointId: string | null;
  readonly baseContext?: AgentRunContext;
  readonly assignment: ReviewTaskAssignment;
  /** First finding reference number allocated to this round's current findings. */
  readonly nextFindingNumber: number;
}

/** Stored Review task result with private checkpoint data outside model content. */
export type ReviewStoredTaskResult = ReviewTaskResult & {
  checkpoint?: ReviewCheckpoint;
  /** Exact pointer retained instead of redelivering a previously saved checkpoint. */
  readonly repeatedCheckpointId?: string;
  /** A later checkpoint on this branch superseded this collected result. */
  readonly superseded?: true;
  interruption?: ReviewInterruption;
  resumedFrom?: string;
  /** Retain the frozen snapshot fact for hints when a repeat omits the private checkpoint. */
  readonly matchesCommit?: boolean;
  /** Full reassessment must start fresh once the verification base has advanced. */
  readonly rebasedVerification?: true;
};
