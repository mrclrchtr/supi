import type {
  AgentRunAuxiliaryModelSnapshot,
  AgentRunContext,
  AgentRunProviderAuthority,
  AgentRunRegistry,
} from "@mrclrchtr/supi-agent-runtime/api";
import { combineAgentRunUsage, raceAgentRunStartup } from "@mrclrchtr/supi-agent-runtime/api";
import type { InspectionConfig } from "@mrclrchtr/supi-code-intelligence/headless";
import { supiProjectTrustFor } from "@mrclrchtr/supi-core/config";
import type { ChildWebToolProvision } from "@mrclrchtr/supi-core/session";
import type { LocalReviewAuditStore } from "../../audit/local-review-audit-store.ts";
import type { ReviewCriteriaChange } from "../../criteria-types.ts";
import { summarizeReviewSnapshot } from "../../git.ts";
import {
  executeMeasuredReviewTasks,
  prepareReviewWithPilot,
  type ReviewPilotOptions,
  type ReviewPilotRun,
} from "../../pilot/measure.ts";
import { reviewerModels } from "../../reviewer-models.ts";
import type { resolveReviewCriteria } from "../../target/criteria.ts";
import type { ReviewInstructionFiles } from "../../target/instruction-files.ts";
import type { ReviewThinkingLevel } from "../../thinking.ts";
import type {
  ReviewBatchDetails,
  ReviewInput,
  ReviewInspectionResume,
  ReviewModelSelection,
  ReviewScope,
  ReviewSnapshot,
  ReviewTargetSpec,
  ReviewTaskResult,
} from "../../types.ts";
import type { ReviewWorkspace } from "../../workspace/review-workspace.ts";
import type { ReviewRunCapture, ReviewRunContinuation } from "./checkpoint-types.ts";
import {
  executeReviewTasks,
  type ReviewExecutionBatch,
  type ReviewExecutionUpdate,
} from "./execution.ts";
import { prepareVerifications, resolvePreparedCriteria } from "./workflow-continuation.ts";
import {
  bootstrapReviewWorkspace,
  captureReviewerAuxiliaryModels,
  materializeReviewWorkspaceWithScope,
  resolveReviewInput,
  reviewModeSnapshot,
  reviewWorkspaceCleanupReason,
  targetRuleError,
} from "./workflow-target.ts";

/** Tool update callback signature shared across workflow adapters. */
type OnUpdate = ReviewExecutionUpdate;

/** Complete caller-defined Review request. */
export interface RunReviewInput {
  cwd: string;
  providerAuthority?: AgentRunProviderAuthority;
  target: ReviewTargetSpec;
  review: ReviewInput;
  /** Optional batch-level path focus, validated in the frozen after state. */
  scope?: ReviewScope;
  /** Common reviewer, or the first selected reviewer in a mixed Review. */
  reviewerModel: ReviewModelSelection;
  /** Session limit for an independent additional reviewer. */
  secondOpinion?: {
    readonly timeoutMs: number;
    readonly slot: number;
    readonly primaryExecutionId?: string;
  };
  /** Resolved primary models by task ID when a Review uses multiple selections. */
  readonly taskModels?: ReadonlyMap<string, ReviewModelSelection>;
  /** Per-task requests when thinking levels differ, independent of model selection. */
  readonly taskThinkingLevels?: ReadonlyMap<string, ReviewThinkingLevel>;
  /** Requested thinking level for the first reviewer and default for all tasks. */
  reviewerThinkingLevel?: ReviewThinkingLevel;
  /** Opt Reviewer investigation into Pi codemode and scoped auxiliary models. */
  reviewerCodemodeEnabled?: boolean;
  /** Reviewer Web Access snapshot captured in the containing session; omitted means none. */
  reviewerWebTools?: ChildWebToolProvision;
  /** Optional explicit second model for fresh inspection or Submission Recovery. */
  recoveryModel?: ReviewModelSelection;
  /** Requested recovery model id when configuration did not resolve. */
  recoveryModelId?: string;
  /** Shell command run once before reviewer fan-out. */
  bootstrapCommand?: string;
  projectTrusted?: boolean;
  /** Project selections must resolve in the frozen target, even on ID collisions. */
  projectProfileIds?: readonly string[];
  /** Present when local reviewer replay is enabled. */
  auditStore?: LocalReviewAuditStore;
  /** Registry for the Pi runtime that owns the Review request. */
  registry?: AgentRunRegistry;
  /** Internal pilot measurement opt-in; omitted until the pilot is activated. */
  pilot?: ReviewPilotOptions;
  signal?: AbortSignal;
  onUpdate?: OnUpdate;
  /** Review Follow-up state; absent for fresh Reviews. */
  continuation?: ReviewRunContinuation;
  /** Private capture sink for checkpoint assembly; never serialized. */
  capture?: ReviewRunCapture;
}

/**
 * A Review that passed the start boundary: its target is frozen in a verified Review Workspace,
 * any configured Dependency Bootstrap has run, and its tasks are resolved. The owner must pass it
 * to {@link executePreparedReview}, which removes the workspace once every task is terminal.
 */
export interface PreparedReview {
  /** Execution settings without the original signal, progress callback, and pilot options. */
  readonly request: Omit<RunReviewInput, "signal" | "onUpdate" | "pilot">;
  /** Resolved snapshot, with the after-state title applied for all-state batches. */
  readonly snapshot: ReviewSnapshot;
  readonly review: ReviewInput;
  readonly scope: ReviewScope;
  /** Frozen workspace and its Review Workspace Receipt. */
  readonly workspace: ReviewWorkspace;
  readonly dependencyBootstrapConfigured: boolean;
  /** Repository instruction files shared by the batch. */
  readonly instructionFiles: ReviewInstructionFiles;
  readonly inspectionConfig: InspectionConfig;
  /** Private criteria frozen for each task before bootstrap. */
  readonly criteria?: Awaited<ReturnType<typeof resolveReviewCriteria>>["criteria"];
  /** Structured criteria differences against the predecessor checkpoint, for follow-ups. */
  readonly criteriaChanges?: ReadonlyMap<string, readonly ReviewCriteriaChange[]>;
  readonly authorizedAuxiliaryModels?: AgentRunAuxiliaryModelSnapshot;
  /** Internal verification packets validated before the shared bootstrap. */
  readonly verifications?: Awaited<ReturnType<typeof prepareVerifications>>;
  /** Opt-in pilot measurement of this Review; absent when not opted in. */
  readonly pilot?: ReviewPilotRun;
}

/** Result of {@link prepareReview}: a prepared Review or the reason no Review can start. */
export type PrepareReviewOutcome =
  | { kind: "prepared"; review: PreparedReview }
  | { kind: "no-target"; reason: string }
  | { kind: "invalid"; reason: string; cause?: unknown };

/** Cancellation and progress for executing one prepared Review. */
export interface ExecutePreparedReviewControl {
  signal?: AbortSignal;
  onUpdate?: OnUpdate;
  /** Batch identity and per-task result observer of a Background Review. */
  batch?: ReviewExecutionBatch;
}

/**
 * Run the Review start boundary: validate input, resolve the Review Target, materialize and verify
 * the Review Workspace, and run any configured Dependency Bootstrap. Any failure removes the
 * workspace; cancellation rejects after that cleanup.
 */
export async function prepareReview(input: RunReviewInput): Promise<PrepareReviewOutcome> {
  input.signal?.throwIfAborted();
  return prepareReviewWithPilot(input.pilot, input, async (pilot) => {
    if (input.secondOpinion?.primaryExecutionId !== undefined) {
      const status = pilot?.checkPrimary() ?? "unavailable";
      if (status !== "ok") return { kind: "invalid" as const, reason: linkErrors[status] };
    }
    return prepareReviewCore(input, pilot);
  });
}

const linkErrors = {
  unavailable:
    "Review Pilot measurement is unavailable. Check the owning session and enable the Review Pilot.",
  ineligible:
    "Unknown or ineligible primary Review. Use a measured fresh committed change on this branch.",
  mismatch:
    "The primary Review covers a different committed change. Use its exact commits and patch.",
};

/** A missing measurement is harmless unless the caller explicitly requested a comparison. */
function frozenPilot(input: RunReviewInput, snapshot: ReviewSnapshot, pilot?: ReviewPilotRun) {
  const status = pilot?.freeze(snapshot) ?? "unavailable";
  if (status === "ok") return { pilot };
  return input.secondOpinion?.primaryExecutionId === undefined
    ? {}
    : { reason: linkErrors[status] };
}

async function prepareReviewCore(
  input: RunReviewInput,
  pilot?: ReviewPilotRun,
): Promise<PrepareReviewOutcome> {
  const capture = captureReviewerAuxiliaryModels(
    input.reviewerCodemodeEnabled,
    input.providerAuthority,
  );
  const { result: captureResult } = raceAgentRunStartup(capture, input.signal);
  const authorizedAuxiliaryModels = await captureResult;
  input.signal?.throwIfAborted();
  const resolved = await resolveReviewInput(input);
  if (resolved.kind !== "ready") return resolved;
  const { snapshot: resolvedSnapshot, review, scope } = resolved;
  const ruleError = await targetRuleError(
    resolvedSnapshot,
    review,
    input.signal,
    input.continuation?.resume?.snapshot,
  );
  if (ruleError) return { kind: "invalid" as const, reason: ruleError };
  const snapshot = reviewModeSnapshot(resolvedSnapshot, review);

  const presentation = {
    completedCount: 0,
    totalCount: review.tasks.length,
    targetTitle: snapshot.title,
    ...reviewerModels(input.reviewerModel, input.taskModels),
    ...(review.sharedContext ? { sharedContext: review.sharedContext } : {}),
    ...(scope.paths?.length ? { scope } : {}),
    tasks: review.tasks,
    taskIds: review.tasks.map((task) => task.id),
  };
  input.onUpdate?.({
    content: [{ type: "text", text: "Freezing Review Workspace…" }],
    details: presentation,
  });
  const materializedWorkspace = await materializeReviewWorkspaceWithScope(
    snapshot,
    scope,
    input.signal,
  );
  if (materializedWorkspace.kind === "invalid") return materializedWorkspace;
  const { workspace } = materializedWorkspace;

  const trust = supiProjectTrustFor(input.cwd, input.projectTrusted ?? false);
  const preparedCriteria = await resolvePreparedCriteria({
    workspace,
    cwd: input.cwd,
    review,
    scope,
    trust,
    projectProfileIds: input.projectProfileIds,
    snapshot,
    continuation: input.continuation,
    capture: Boolean(input.capture),
    signal: input.signal,
  });
  if (preparedCriteria.kind === "invalid") return preparedCriteria;
  const { selection, criteriaDigests, criteriaIdentities, criteriaChanges } = preparedCriteria;

  let verifications: Awaited<ReturnType<typeof prepareVerifications>>;
  try {
    verifications = await prepareVerifications(input, snapshot, workspace, preparedCriteria);
    input.signal?.throwIfAborted();
  } catch (error) {
    const warning = await workspace.cleanup();
    input.signal?.throwIfAborted();
    const reason = error instanceof Error ? error.message : "Could not prepare Fix Verification.";
    return { kind: "invalid", reason: reviewWorkspaceCleanupReason(reason, warning) };
  }

  let dependencyBootstrapConfigured: boolean;
  try {
    dependencyBootstrapConfigured = await bootstrapReviewWorkspace({
      cwd: workspace.cwd,
      command: input.bootstrapCommand,
      presentation,
      signal: input.signal,
      onUpdate: input.onUpdate,
    });
  } catch {
    await workspace.cleanup();
    input.signal?.throwIfAborted();
    return { kind: "invalid" as const, reason: "Configured Dependency Bootstrap failed." };
  }

  const measured = frozenPilot(input, snapshot, pilot);
  if (measured.reason) {
    const warning = await workspace.cleanup();
    return { kind: "invalid", reason: reviewWorkspaceCleanupReason(measured.reason, warning) };
  }
  if (input.capture) {
    input.capture.prepared = {
      repositoryRoot: snapshot.repositoryRoot,
      requestedTarget: snapshot.requestedTarget,
      snapshot: {
        target: snapshot.target,
        diffHash: snapshot.diffHash,
        matchesCommit: workspace.matchesCommit,
      },
      criteriaDigests,
      criteriaIdentities,
    };
  }

  const { signal: _signal, onUpdate: _onUpdate, pilot: _pilot, ...request } = input;
  return {
    kind: "prepared",
    review: {
      request,
      snapshot,
      review,
      scope,
      workspace,
      dependencyBootstrapConfigured,
      ...selection,
      verifications,
      criteriaChanges,
      ...(authorizedAuxiliaryModels ? { authorizedAuxiliaryModels } : {}),
      pilot: measured.pilot,
    },
  };
}

/**
 * Run the Reviewer Sessions of a prepared Review in its frozen workspace, then remove the workspace
 * once every Review Task is terminal. A cleanup failure becomes the result's cleanup warning.
 */
export async function executePreparedReview(
  prepared: PreparedReview,
  control: ExecutePreparedReviewControl = {},
) {
  const { request, snapshot, review, scope, workspace, pilot } = prepared;
  let results: ReviewTaskResult[];
  let cleanupWarning: Awaited<ReturnType<typeof workspace.cleanup>>;
  try {
    results = await executeMeasuredReviewTasks(pilot, () =>
      executeReviewTasks({
        workspaceCwd: workspace.cwd,
        snapshot,
        review,
        scope,
        model: request.reviewerModel,
        taskModels: request.taskModels,
        taskThinkingLevels: request.taskThinkingLevels,
        secondOpinion: request.secondOpinion,
        reviewerThinkingLevel: request.reviewerThinkingLevel,
        projectTrusted: request.projectTrusted,
        signal: control.signal,
        onUpdate: control.onUpdate,
        audit: request.auditStore
          ? { store: request.auditStore, workspaceReceipt: workspace.receipt }
          : undefined,
        dependencyBootstrapConfigured: prepared.dependencyBootstrapConfigured,
        criteria: prepared.criteria,
        criteriaChanges: prepared.criteriaChanges,
        instructionFiles: prepared.instructionFiles,
        inspectionConfig: prepared.inspectionConfig,
        providerAuthority: request.providerAuthority,
        recoveryModel: request.recoveryModel,
        recoveryModelId: request.recoveryModelId,
        registry: request.registry,
        reviewerCodemodeEnabled: request.reviewerCodemodeEnabled ?? false,
        authorizedAuxiliaryModels: prepared.authorizedAuxiliaryModels,
        reviewerWebTools: request.reviewerWebTools,
        targetDiff: workspace.targetDiff,
        batch: control.batch,
        pilot,
        continuation: request.continuation,
        verifications: prepared.verifications,
        ...(request.capture && !request.secondOpinion
          ? {
              onTaskContext: (
                taskId: string,
                context: AgentRunContext | undefined,
                interruption?: ReviewInspectionResume,
              ) => {
                if (!request.capture) return;
                request.capture.taskContexts ??= new Map();
                request.capture.taskContexts.set(taskId, context);
                if (interruption) {
                  request.capture.interruptions ??= new Map();
                  request.capture.interruptions.set(taskId, interruption);
                }
              },
            }
          : {}),
      }),
    );
  } finally {
    cleanupWarning = await workspace.cleanup();
  }
  const details = reviewBatchDetails(prepared, results, cleanupWarning);
  const usage = combineAgentRunUsage(results.map((result) => result.usage));
  pilot?.settleReview({ snapshot, results });
  return { kind: "completed" as const, details, ...(usage ? { usage } : {}) };
}

/**
 * Review Engine details of a prepared Review with the given task results. A running Background
 * Review passes only its finished results.
 */
export function reviewBatchDetails(
  prepared: PreparedReview,
  results: ReviewTaskResult[],
  cleanupWarning?: ReviewBatchDetails["cleanupWarning"],
): ReviewBatchDetails {
  const { snapshot, review, scope, workspace, pilot } = prepared;
  return {
    kind: "review-batch",
    ...(prepared.request.secondOpinion ? { secondOpinion: true as const } : {}),
    ...(pilot ? { executionId: pilot.executionId } : {}),
    snapshot: summarizeReviewSnapshot(snapshot),
    review,
    ...(scope.paths?.length ? { scope } : {}),
    workspaceReceipt: workspace.receipt,
    ...(cleanupWarning ? { cleanupWarning } : {}),
    results,
  };
}

/** Execute one caller-defined Review in the foreground: prepare it, then run it to completion. */
export async function runReview(input: RunReviewInput) {
  const prepared = await prepareReview(input);
  if (prepared.kind !== "prepared") return prepared;
  return executePreparedReview(prepared.review, {
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.onUpdate ? { onUpdate: input.onUpdate } : {}),
  });
}
