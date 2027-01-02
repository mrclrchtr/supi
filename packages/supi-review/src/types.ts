// biome-ignore lint/style/noExcessiveLinesPerFile: shared review type surface stays auditable in one module.
import type { ModelThinkingLevel, Usage } from "@earendil-works/pi-ai";
import type {
  AgentRunAuxiliaryModelSnapshot,
  AgentRunContext,
  AgentRunDiagnostics,
  AgentRunProviderAuthority,
  AgentRunRegistry,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { InspectionConfig } from "@mrclrchtr/supi-code-intelligence/headless";
import type { ChildWebToolProvision } from "@mrclrchtr/supi-core/session";
import type { LocalReviewAuditStore } from "./audit/local-review-audit-store.ts";
import type { ReviewCriteriaChange, ReviewIssueIdentity } from "./criteria-types.ts";
import type {
  ReviewFindingReconciliation,
  ReviewObligation,
  ReviewReconciliationContext,
} from "./reconciliation-types.ts";
import type { ReviewerModels } from "./reviewer-models.ts";
import type { ReviewThinkingLevel } from "./thinking.ts";
import type { InstructionFileUsage } from "./tool/review_run/instruction-usage.ts";
import type { prepareVerification } from "./tool/review_run/verification-protocol.ts";
import type { VerificationSubmission } from "./tool/review_run/verification-submission.ts";
import type { ReviewWorkspaceCleanupWarning } from "./workspace/review-workspace.ts";

/** A full Git commit id after target resolution. */
export type CommitId = string;

/** Public Review Target input. Omit it, or use an empty object, for the current filesystem. */
export type ReviewTargetSpec =
  | { workingTree?: never; committed?: never }
  | { workingTree: WorkingTreeReviewTarget; committed?: never }
  | { workingTree?: never; committed: CommittedReviewTarget };

/** Target source for the frozen current filesystem. */
export interface WorkingTreeReviewTarget {
  /** Optional before commit syntax. The Review Engine resolves it once. */
  from?: string;
}

/** Target source for exact committed Git state. */
export interface CommittedReviewTarget {
  /** Optional before commit syntax. The Review Engine resolves it once. */
  from?: string;
  /** Optional after commit syntax. It defaults to HEAD. */
  to?: string;
}

/** Exact target state used by the Review Engine after endpoint resolution. */
export interface ResolvedReviewTarget {
  /** Exact before commit or the filesystem freeze base. */
  fromCommit?: CommitId;
  /** Exact captured HEAD for a filesystem target, or exact committed after state. */
  toCommit: CommitId;
  /** True when the after state is the frozen current filesystem. */
  includeUncommittedChanges: boolean;
}

export interface DiffStats {
  files: number;
  additions: number;
  deletions: number;
}

/** One changed path with Git status and per-file line statistics. */
export interface ReviewChange {
  /** Git name-status token, such as `M`, `A`, `D`, or `R100`. */
  status: string;
  /** Path on the target's after side, or the deleted path when no after-side path exists. */
  path: string;
  /** Before-side path for a detected rename or copy. */
  previousPath?: string;
  /** Null for binary changes. */
  additions: number | null;
  /** Null for binary changes. */
  deletions: number | null;
}

/** Concrete target metadata and diff identity resolved before reviewer execution. */
export interface ReviewSnapshot {
  /** Canonical worktree root retained only inside the Review Engine. */
  repositoryRoot: string;
  requestedTarget: ReviewTargetSpec;
  target: ResolvedReviewTarget;
  title: string;
  /**
   * Present only when the before commit is not an ancestor of the after commit. The target stays
   * the exact two-dot comparison; `mergeBase` is absent when the commits share no history.
   */
  divergedFrom?: { mergeBase?: CommitId };
  changes: ReviewChange[];
  /** SHA-256 of the exact canonical target patch bytes. */
  diffHash: string;
  stats: DiffStats;
}

export type ReviewSnapshotSummary = Omit<ReviewSnapshot, "repositoryRoot">;

/** Post-materialization proof that a Review Workspace matches its pinned target. */
export interface ReviewWorkspaceReceipt {
  status: "verified";
  fromCommit?: CommitId;
  toCommit: CommitId;
  includeUncommittedChanges: boolean;
  expectedWorkspaceHead: CommitId;
  observedWorkspaceHead: CommitId;
  expectedDiffHash: string;
  observedDiffHash: string;
  changedPathCount: number;
}

/** Opaque identifier for an opt-in local reviewer replay artifact. */
export interface ReviewAuditReference {
  artifactId: string;
  expiresAt: string;
}

/** Required evidence view and finding policy for one Review Task. */
export type ReviewMode = "change" | "state";

/** A repository document or exact Markdown heading path in the frozen after state. */
export interface ReviewSource {
  path: string;
  section?: string[];
}

/** A current GitHub issue body or exact Markdown heading path selected by the caller. */
export interface GitHubIssueSource {
  githubIssue: string;
  section?: string[];
}

/** One independent caller-defined review objective. */
export interface ReviewTask {
  id: string;
  instructions?: string;
  profile?: string;
  sources?: (ReviewSource | GitHubIssueSource)[];
  /** Required evidence view and finding policy. */
  mode: ReviewMode;
}

/** Optional batch-level path focus that remains separate from the Review Target. */
export interface ReviewScope {
  /** Repository-relative paths that focus every task without restricting inspection. */
  paths?: string[];
}

/** Semantic input shared with the reviewer tasks in one run. */
export interface ReviewInput {
  sharedContext?: string;
  tasks: ReviewTask[];
}

export type FindingImpact = "low" | "medium" | "high";
export type FindingEffort = "small" | "medium" | "large";
export type TaskVerdict = "pass" | "pass_with_findings" | "issues" | "incomplete";

/** A reviewer's structured statement about Review Criteria Source coverage. */
export type CriteriaCoverage = { status: "complete" } | { status: "incomplete"; reason: string };

/** Machine-derived count of all findings, including their acceptance and impact split. */
export interface FindingCounts {
  total: number;
  blocking: number;
  nonBlocking: number;
  byImpact: Record<FindingImpact, number>;
}

export interface ReviewLocation {
  path: string;
  startLine: number;
  endLine: number;
}

/** One structured issue submitted by a reviewer task. */
export interface ReviewFinding {
  title: string;
  description: string;
  blocksAcceptance: boolean;
  impact: FindingImpact;
  effort: FindingEffort;
  confidence: number;
  location?: ReviewLocation;
}

/** Fixed Review Engine-owned submission grammar. */
export interface ReviewSubmission {
  summary: string;
  findings: ReviewFinding[];
  criteriaCoverage: CriteriaCoverage;
}

export interface NormalizedReviewSubmission extends ReviewSubmission {
  /** Evidence linking previously accepted limitations to new full-review findings. */
  reopened?: VerificationSubmission["reopened"];
  verdict: TaskVerdict;
  findingCounts: FindingCounts;
  reconciliation?: ReviewFindingReconciliation[];
  obligations?: ReviewObligation[];
}

/** Provenance for one finite same-session Submission Recovery chain. */
export interface SubmissionRecovery {
  /** First protocol violation observed during inspection or a recovery turn. */
  readonly guardTrigger?: "text_after_submission" | "duplicate_submission";
  readonly status: "succeeded" | "declined" | "exhausted" | "interrupted" | "not-started";
  /** Selected at interruption, not proof of provider access or billable usage. */
  readonly pendingModelId?: string;
  readonly attempts: readonly SubmissionRecoveryAttempt[];
  readonly declineReason?: string;
}

/** One model's bounded Submission Recovery Turn. */
export interface SubmissionRecoveryAttempt {
  readonly modelId: string;
  readonly outcome:
    | "submitted"
    | "declined"
    | "no-terminal-output"
    | "model-switch-failed"
    | "provider-failed";
  readonly usage?: Usage;
}

export type ReviewModelSelection = import("@mrclrchtr/supi-core/model-selection").ModelSelection;

/** Runtime diagnostics retained under review's existing failure vocabulary. */
export type ChildFailureDiagnostics = AgentRunDiagnostics;

export type ChildFailureCode =
  | "session-creation-failed"
  | "prompt-rejected"
  | "missing-structured-output"
  | "provider-error"
  | "unexpected-runner-failure";

export type ChildFailedResult =
  | { failureCode: "session-creation-failed"; diagnostics?: never; failureReason?: never }
  | {
      failureCode: Exclude<ChildFailureCode, "session-creation-failed">;
      diagnostics: ChildFailureDiagnostics;
      /** Safe, actionable reason for a terminal failure, such as missing Target Evidence. */
      failureReason?: string;
    };

/** Typed result of running one isolated child session. */
export type ChildRunOutcome<T> = (
  | { kind: "success"; value: T; usage?: Usage }
  | ({ kind: "failed"; usage?: Usage } & ChildFailedResult)
  | { kind: "canceled"; diagnostics: ChildFailureDiagnostics; usage?: Usage }
  | { kind: "timeout"; timeoutMs: number; diagnostics: ChildFailureDiagnostics; usage?: Usage }
) & { context?: AgentRunContext; toolUsage?: Usage | null };

export interface ReviewProgress {
  turns: number;
  toolUses: number;
  toolErrors?: number;
  tokens?: {
    input: number;
    output: number;
    /** Reasoning tokens, when the provider reports them. */
    reasoning?: number;
    total: number;
    cacheRead?: number;
    cacheWrite?: number;
  };
}

/** Parent-facing execution provenance for an unavailable Reviewer Extension Set capability. */
export interface ReviewerCapabilityWarning {
  message: string;
}

export interface ReviewerAuditRequest {
  store: LocalReviewAuditStore;
  workspaceReceipt: ReviewWorkspaceReceipt;
}

/** Private native history from an interrupted inspection, never a completed checkpoint. */
export interface ReviewInspectionResume {
  readonly context: AgentRunContext;
  /** Identifies the current assignment even if compaction removed it from the projection. */
  readonly packetEntryId: string;
  readonly followUp: boolean;
}

/** Task and workspace data used for inspection, independent of session capabilities. */
export interface ReviewerTaskInput {
  /** Continue inspection of this same frozen assignment, not a new follow-up. */
  resume?: ReviewInspectionResume;
  prompt: string;
  /** Optional restored reviewer context for a follow-up or interrupted inspection. */
  context?: AgentRunContext;
  /** Predecessor findings and carried obligations for a follow-up Reviewer Session. */
  reconciliation?: ReviewReconciliationContext;
  /** Capture the final Reviewer Session context for a checkpoint consumer. */
  captureContext?: boolean;
  /** The retained packet itself includes the complete selected target content. */
  packetContainsTarget?: boolean;
  /** Internal verification protocol and terminal tools for this partial assessment only. */
  verification?: Pick<
    ReturnType<typeof prepareVerification>,
    "promptAdditions" | "submissionTools"
  >;
  /** Additional attributable comparison, including changes reverted relative to the original base. */
  verificationDelta?: { readonly fromCommit: string; readonly changes: readonly ReviewChange[] };
  /** Workspace-relative saved patch, absent for state reviews. */
  targetDiffPath?: string;
  packetHash: string;
  task: ReviewTask;
  cwd: string;
  snapshot: ReviewSnapshot;
  /** A parent-owned bootstrap was configured, so reviewers must not bootstrap independently. */
  dependencyBootstrapConfigured?: boolean;
  signal?: AbortSignal;

  /** Caller-authorized instructions and exclusions, independent of workspace trust. */
  inspectionConfig?: InspectionConfig;
  /** Instruction files embedded in `prompt`; directory Orientation names them instead of repeating them. */
  knownInstructionPaths?: readonly string[];
  /** Package instruction files the packet indexes without embedding; their use is counted. */
  indexedInstructionPaths?: readonly string[];
  onProgress?: (progress: ReviewProgress) => void;
  /** Shared viewer group for the independent Reviewer Sessions in one Review. */
  runGroupId?: string;
  /** Agent Run Registry key for this Reviewer Run; generated when omitted. */
  runKey?: string;
}

/** Session capabilities chosen before opening the Review. */
export interface ReviewerCapabilities {
  timeoutMs?: number;
  /** False restricts recovery to guard interruptions with retained Target Evidence. */
  submissionRecoveryEnabled?: boolean;
  retrospectiveEnabled?: boolean;
  /** Enable codemode scripting during Reviewer investigation, never during recovery. */
  reviewerCodemodeEnabled?: boolean;
  /** Reviewer Web Access snapshot for this Review; investigation only, never recovery. */
  reviewerWebTools?: ChildWebToolProvision;
  providerAuthority?: AgentRunProviderAuthority;
  /** Optional explicit second model for fresh inspection or Submission Recovery. */
  recoveryModel?: ReviewModelSelection;
  /** Requested recovery model id when configuration did not resolve. */
  recoveryModelId?: string;
  projectTrusted?: boolean;
  /** Registry for the Pi runtime that owns this Reviewer. */
  registry?: AgentRunRegistry;
}

/** Complete runner input after binding a task to its configured Reviewer. */
export interface ReviewerInvocation extends ReviewerTaskInput, ReviewerCapabilities {
  /** Frozen classifier/image authorization shared across Reviewer siblings in this Review. */
  authorizedAuxiliaryModels?: AgentRunAuxiliaryModelSnapshot;
  /** Requested level for this Reviewer Session; omitted values keep the package default. */
  requestedThinkingLevel?: ReviewThinkingLevel;
  /** Preflight result for configured Reviewers; direct runner calls resolve it locally. */
  effectiveThinkingLevel?: ModelThinkingLevel;
  model: ReviewModelSelection;
  audit?: ReviewerAuditRequest;
}

export type ReviewerExtensionSetStatus = "active" | "degraded" | "unobserved";

/** Full submissions still need verdict derivation; verification is normalized at submission. */
export type ReviewerSubmission =
  (ReviewSubmission & { assessment?: "full" }) | VerificationSubmission;

export type ReviewerRunResult = ChildRunOutcome<ReviewerSubmission> & {
  /** Private inspection state retained after a provider outage or timeout. */
  interruption?: ReviewInspectionResume;
  /** Safe reason why an interrupted inspection could not be retained. */
  resumeUnavailable?: string;
  modelId: string;
  requestedThinkingLevel: ReviewThinkingLevel;
  effectiveThinkingLevel: ModelThinkingLevel;
  reviewerExtensionSetStatus: ReviewerExtensionSetStatus;
  capabilityWarnings?: ReviewerCapabilityWarning[];
  audit?: ReviewAuditReference;
  submissionRecovery?: SubmissionRecovery;
  /** How the Reviewer reached indexed package instruction files; omitted when none were indexed. */
  instructionFileUsage?: InstructionFileUsage;
};

/** Why a completed Review Task has no continuation checkpoint. */
export type ReviewCheckpointUnavailableReason = "missing-context" | "empty-delta";

/** A prior confirmed, relevant judgment, not a new assessment of the live checkout. */
export interface ReusedAssessment {
  findingPosition: number;
  sourceExecutionId: string;
  sourcePosition: number;
  sourceReference: string;
}

interface ReviewTaskResultIdentity {
  /** External criteria provenance, even if the task has no checkpoint. */
  issueSources?: ReviewIssueIdentity[];
  /** Changed inputs to this task's criteria, never included for state tasks. */
  changedCriteriaFiles?: string[];
  /** Current-review criteria differences from the previous follow-up checkpoint. */
  criteriaChanges?: ReviewCriteriaChange[];
  taskId: string;
  /** Stable reference for continuing this completed task as a Review Follow-up. */
  conversationId?: string;
  /** Present when the completed report is preserved without a usable continuation checkpoint. */
  checkpointUnavailable?: ReviewCheckpointUnavailableReason;
  mode: ReviewMode;
  modelId: string;
  /** Requested Reviewer Thinking Level for this task. */
  requestedThinkingLevel: ReviewThinkingLevel;
  /** Effective Reviewer Thinking Level after model capability clamping. */
  effectiveThinkingLevel: ModelThinkingLevel;
  /** SHA-256 of the exact reviewer packet bytes. */
  packetHash: string;
  /** Aggregate nested-model usage for this task, when reported by the provider. */
  usage?: Usage;
  /** Remaining usage for Pi after model attribution; null if fully recorded. */
  toolUsage?: Usage | null;
  /** Reviewer Extension Set capability degradation, kept separate from findings. */
  capabilityWarnings?: ReviewerCapabilityWarning[];
  /** Provenance for a Submission Recovery chain, when one started. */
  submissionRecovery?: SubmissionRecovery;
  /** Local-only opt-in reviewer replay, never included inline in review output. */
  audit?: ReviewAuditReference;
}

interface ReviewResumeAvailability {
  /** Opaque handle for continuing this interrupted inspection. */
  resumeId?: string;
  /** Safe reason why inspection cannot continue. */
  resumeUnavailable?: string;
}

export type ReviewTaskResult = ReviewTaskResultIdentity &
  (
    | ({
        status: "completed";
        /** Stable per-task finding references parallel to findings, assigned at result assembly. */
        findingReferences?: string[];
        /** Branch-local assessment sources selected at first complete delivery. */
        reusedAssessments?: ReusedAssessment[];
      } & ((NormalizedReviewSubmission & { assessment?: "full" }) | VerificationSubmission))
    | (ReviewResumeAvailability & {
        status: "failed";
        failureCode: ChildFailureCode;
        diagnostics?: ChildFailureDiagnostics;
        /** Safe, actionable reason for a terminal failure, such as missing Target Evidence. */
        failureReason?: string;
      })
    | (ReviewResumeAvailability & {
        status: "canceled";
        diagnostics: ChildFailureDiagnostics;
      })
    | (ReviewResumeAvailability & {
        status: "timeout";
        timeoutMs: number;
        diagnostics: ChildFailureDiagnostics;
      })
  );

/** Retrieval metadata for one bounded page of paged Review tool output, such as `review_audit`. */
export interface TextPageReference {
  artifactId: string;
  offset: number;
  nextOffset?: number;
  totalCharacters: number;
}

export interface ReviewBatchDetails extends ReviewerModels {
  /** Assignment at resume launch; never includes saved messages or a reusable handle. */
  resumeInfo?: {
    model: string;
    thinkingLevel: ModelThinkingLevel;
    originalExecutionId?: string;
    primaryExecutionId?: string;
    slot?: number;
    timeoutMs?: number;
  };
  /** Optional reports never replace the primary verdict or prescribe primary actions. */
  secondOpinion?: true;
  kind: "review-batch";
  /** Identifies this exact ordered set of delivered change checkpoints. */
  followUpId?: string;
  /** Why the completed report cannot be verified as one unit. */
  verificationUnavailable?: string;
  /** Per-collection visibility on the active branch, independent of Usage and checkpoints. */
  delivery?: { taskId: string; status: "new" | "repeat" }[];
  /** Stable execution identity of an opted-in measured Review; absent when unmeasured. */
  executionId?: string;
  snapshot: ReviewSnapshotSummary;
  review: ReviewInput;
  /** Optional path focus validated against the frozen after state. */
  scope?: ReviewScope;
  /** Verification receipt for the shared frozen Review Workspace. */
  workspaceReceipt: ReviewWorkspaceReceipt;
  results: ReviewTaskResult[];
  cleanupWarning?: ReviewWorkspaceCleanupWarning;
  output?: ReviewReportReference;
}

/** Where to read the full report; older session entries lack compact metadata. */
export interface ReviewReportReference {
  /** The result is a finding index, not a prefix of the file. */
  compact?: true;
  /** The index itself exceeded Pi's output limits. */
  overviewTruncated?: true;
  /** Whether the tool result shows only the head of the report. */
  truncated: boolean;
  /** Length of the complete report in UTF-16 code units. */
  totalCharacters: number;
  /** Spill file with the complete report; absent for inline fallback or a failed write. */
  fullOutputPath?: string;
  /** 1-based line of the spill file where the omitted part starts; set when cut. */
  nextOffset?: number;
}

export interface ReviewPacket {
  prompt: string;
  /** True only when the packet embeds the selected target files in full. */
  packetContainsTarget: boolean;
  /** SHA-256 of prompt encoded as UTF-8, used to verify adapter parity. */
  packetHash: string;
  taskId: string;
}
