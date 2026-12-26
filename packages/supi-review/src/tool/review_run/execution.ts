import { randomUUID } from "node:crypto";
import type {
  AgentRunAuxiliaryModelSnapshot,
  AgentRunProviderAuthority,
  AgentRunRegistry,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { ChildWebToolProvision } from "@mrclrchtr/supi-core/session";
import type { ReviewCriteriaChange } from "../../criteria-types.ts";
import { measurePilotTask, type ReviewPilotRun } from "../../pilot/measure.ts";
import type { ReviewPilotRecoveryObservation } from "../../pilot/records.ts";
import type { ReviewReconciliationContext } from "../../reconciliation-types.ts";
import { normalizeReviewInput } from "../../review-input.ts";
import { type ReviewerModels, reviewerModels } from "../../reviewer-models.ts";
import type { ReviewTargetDiffFile } from "../../target/diff.ts";
import {
  instructionFilesForMode,
  type ReviewInstructionFiles,
} from "../../target/instruction-files.ts";
import { buildReviewPacket, type ReviewPacketWorkspace } from "../../target/packet.ts";
import {
  clampReviewThinkingLevel,
  REVIEWER_DEFAULT_THINKING_LEVEL,
  type ReviewThinkingLevel,
} from "../../thinking.ts";
import type {
  ReviewBatchDetails,
  ReviewerAuditRequest,
  ReviewerExtensionSetStatus,
  ReviewerInvocation,
  ReviewInput,
  ReviewModelSelection,
  ReviewProgress,
  ReviewScope,
  ReviewSnapshot,
  ReviewTask,
  ReviewTaskResult,
} from "../../types.ts";
import type { ReviewContextCapture, ReviewRunContinuation } from "./checkpoint-types.ts";
import { recordReviewTaskDebugSummary } from "./debug-summary.ts";
import type { InstructionFileUsage } from "./instruction-usage.ts";
import { type ReviewerRecoveryObservation, runReviewer } from "./runner.ts";
import { applyTaskCriteriaChanges } from "./task-criteria.ts";
import { reviewTaskGroup } from "./task-group.ts";
import { reconciliationInput, toTaskResult, unexpectedTaskResult } from "./task-result.ts";
import type { prepareVerification } from "./verification-protocol.ts";

/** One task's compact state while a review batch is still running. */
export interface ReviewExecutionPartialTaskState {
  status: "waiting" | "running" | ReviewTaskResult["status"];
  progress?: ReviewProgress;
}

/** Compact progress details shared by review execution and its TUI renderer. */
export interface ReviewExecutionProgressDetails
  extends Record<string, unknown>,
    ReviewerModels,
    Pick<ReviewBatchDetails, "resumeInfo"> {
  completedCount?: number;
  totalCount?: number;
  targetTitle?: string;
  workspacePath?: string;
  sharedContext?: string;
  scope?: ReviewScope;
  tasks?: ReviewTask[];
  taskIds?: string[];
  taskStates?: Record<string, ReviewExecutionPartialTaskState>;
}

/**
 * Caller-owned identity of one Review's Reviewer Runs: the `/agents` batch, a run key per task,
 * and an observer for each finished task result. Generated or omitted when absent.
 */
export interface ReviewExecutionBatch {
  readonly batchId: string;
  readonly runKeys: ReadonlyMap<string, string>;
  /** Called once per task with its final result; observer errors are ignored. */
  onTaskResult?(result: ReviewTaskResult): void;
}

/** Progress callback shared by batch workflow adapters. */
export type ReviewExecutionUpdate = (result: {
  content: Array<{ type: "text"; text: string }>;
  details: ReviewExecutionProgressDetails;
}) => void;

function emitUpdate(
  onUpdate: ReviewExecutionUpdate | undefined,
  result: Parameters<ReviewExecutionUpdate>[0],
): void {
  try {
    onUpdate?.(result);
  } catch {
    // Progress presentation cannot change review execution semantics.
  }
}

/** Inputs of one Review Task fan-out against an already-frozen Review Workspace. */
export interface ReviewTaskExecution {
  readonly workspaceCwd: string;
  readonly snapshot: ReviewSnapshot;
  readonly review: ReviewInput;
  readonly scope: ReviewScope;
  readonly model: ReviewModelSelection;
  /** Bounded session for a second opinion; never used for primary tasks. */
  readonly secondOpinion?: ReviewerInvocation["secondOpinion"];
  /** Resolved primary models by task ID when a Review uses multiple selections. */
  readonly taskModels?: ReadonlyMap<string, ReviewModelSelection>;
  /** Per-task requests when thinking levels differ, independent of model selection. */
  readonly taskThinkingLevels?: ReadonlyMap<string, ReviewThinkingLevel>;
  /** Defaults to the Reviewer default thinking level. */
  readonly reviewerThinkingLevel?: ReviewThinkingLevel;
  readonly projectTrusted?: boolean;
  readonly inspectionConfig?: ReviewerInvocation["inspectionConfig"];
  readonly signal?: AbortSignal;
  readonly onUpdate?: ReviewExecutionUpdate;
  readonly audit?: ReviewerAuditRequest;
  /** Defaults to `false`. */
  readonly dependencyBootstrapConfigured?: boolean;
  readonly providerAuthority?: AgentRunProviderAuthority;
  readonly recoveryModel?: ReviewModelSelection;
  readonly recoveryModelId?: string;
  readonly registry?: AgentRunRegistry;
  /** Defaults to `false`. */
  readonly reviewerCodemodeEnabled?: boolean;
  readonly authorizedAuxiliaryModels?: AgentRunAuxiliaryModelSnapshot;
  readonly reviewerWebTools?: ChildWebToolProvision;
  readonly targetDiff?: ReviewTargetDiffFile;
  /** Criteria frozen before bootstrap, keyed by task ID. */
  readonly criteria?: ReadonlyMap<string, NonNullable<ReviewPacketWorkspace["criteria"]>>;
  /** Criteria differences from the previous follow-up checkpoint, keyed by task ID. */
  readonly criteriaChanges?: ReadonlyMap<string, readonly ReviewCriteriaChange[]>;
  /** Repository instruction files selected at the start boundary; omitted means none. */
  readonly instructionFiles?: ReviewInstructionFiles;
  readonly batch?: ReviewExecutionBatch;
  /** Opt-in pilot measurement of each task's execution interval. */
  readonly pilot?: ReviewPilotRun;
  /** Restored context, open targets and closed history per continued task. */
  readonly continuation?: ReviewRunContinuation;
  /** Prevalidated packets and terminal tools for explicitly selected partial tasks. */
  readonly verifications?: ReadonlyMap<string, ReturnType<typeof prepareVerification>>;
  /** Private capture of each finalized Reviewer Session context; never serialized. */
  readonly onTaskContext?: ReviewContextCapture;
}

/** Reviewer Session options shared by every task of one fan-out. */
function sharedReviewerOptions(execution: ReviewTaskExecution, runGroupId: string) {
  const {
    authorizedAuxiliaryModels,
    reviewerWebTools,
    recoveryModel,
    recoveryModelId,
    registry,
    audit,
    dependencyBootstrapConfigured,
  } = execution;
  return {
    cwd: execution.workspaceCwd,
    secondOpinion: execution.secondOpinion,
    snapshot: execution.snapshot,
    reviewerCodemodeEnabled: execution.reviewerCodemodeEnabled ?? false,
    ...(authorizedAuxiliaryModels ? { authorizedAuxiliaryModels } : {}),
    ...(reviewerWebTools ? { reviewerWebTools } : {}),
    ...(recoveryModel ? { recoveryModel } : {}),
    ...(recoveryModelId ? { recoveryModelId } : {}),
    ...(registry ? { registry } : {}),
    providerAuthority: execution.providerAuthority,
    projectTrusted: execution.projectTrusted,
    inspectionConfig: execution.inspectionConfig,
    ...(audit ? { audit } : {}),
    ...(dependencyBootstrapConfigured ? { dependencyBootstrapConfigured } : {}),
    signal: execution.signal,
    runGroupId,
  };
}

/** Workspace facts for one task's packet, with the instruction files its Review Mode carries. */
function taskPacketWorkspace(
  execution: ReviewTaskExecution,
  task: ReviewTask,
): { packetWorkspace: ReviewPacketWorkspace; indexedInstructionPaths: string[] } {
  const { targetDiff, instructionFiles } = execution;
  const files = instructionFiles ? instructionFilesForMode(instructionFiles, task.mode) : undefined;
  const continuation = execution.continuation?.tasks.get(task.id);
  const criteriaChanges = execution.criteriaChanges?.get(task.id);
  return {
    packetWorkspace: {
      criteria: execution.criteria?.get(task.id),
      ...(targetDiff ? { targetDiff } : {}),
      dependencyBootstrapRan: execution.dependencyBootstrapConfigured ?? false,
      ...(files ? { instructionFiles: files } : {}),
      reconciliationTargets: continuation?.reconciliationTargets,
      accepted: continuation?.predecessor.result.accepted,
      ...(criteriaChanges !== undefined ? { criteriaChanges } : {}),
      ...(execution.continuation ? { sharedContextPreserved: true } : {}),
    },
    indexedInstructionPaths: files?.indexed.map((file) => file.path) ?? [],
  };
}

function taskInvocation(input: {
  readonly execution: ReviewTaskExecution;
  readonly reviewerOptions: ReturnType<typeof sharedReviewerOptions> & {
    model: ReviewModelSelection;
    requestedThinkingLevel: ReviewThinkingLevel;
  };
  readonly task: ReviewTask;
  readonly packet: ReturnType<typeof buildReviewPacket>;
  readonly packetWorkspace: ReviewPacketWorkspace;
  readonly reconciliation?: ReviewReconciliationContext;
  readonly knownInstructionPaths: readonly string[];
  readonly indexedInstructionPaths: readonly string[];
  readonly onProgress: (progress: ReviewProgress) => void;
}): ReviewerInvocation {
  const {
    execution,
    reviewerOptions,
    task,
    packet,
    packetWorkspace,
    reconciliation,
    knownInstructionPaths,
    indexedInstructionPaths,
    onProgress,
  } = input;
  const verification = execution.verifications?.get(task.id);
  const resume = execution.continuation?.resume?.inspection;
  return {
    ...reviewerOptions,
    verification,
    verificationDelta: verification?.invocation.verificationDelta,
    task,
    prompt: packet.prompt,
    resume,
    context: resume?.context ?? execution.continuation?.tasks.get(task.id)?.baseContext,
    ...reconciliationInput(reconciliation),
    ...(execution.onTaskContext ? { captureContext: true } : {}),
    packetContainsTarget: packet.packetContainsTarget,
    targetDiffPath: task.mode === "change" ? packetWorkspace.targetDiff?.path : undefined,
    packetHash: packet.packetHash,
    ...(knownInstructionPaths.length > 0 ? { knownInstructionPaths } : {}),
    ...(indexedInstructionPaths.length > 0 ? { indexedInstructionPaths } : {}),
    runKey: execution.batch?.runKeys.get(task.id),
    onProgress,
  };
}

function settleReviewTask(
  execution: ReviewTaskExecution,
  taskResult: ReviewTaskResult,
  recovery?: ReviewPilotRecoveryObservation,
): ReviewTaskResult {
  applyTaskCriteriaChanges(execution, taskResult);
  try {
    execution.batch?.onTaskResult?.(taskResult);
  } catch {
    // Result observers cannot change review execution semantics.
  }
  execution.pilot?.taskObserved(taskResult, recovery);
  return taskResult;
}

/** Run all caller-defined tasks concurrently against one already-frozen Review Workspace. */
export async function executeReviewTasks(
  execution: ReviewTaskExecution,
): Promise<ReviewTaskResult[]> {
  const { workspaceCwd, snapshot, scope, onUpdate, instructionFiles, batch } = execution;
  const reviewerThinkingLevel = execution.reviewerThinkingLevel ?? REVIEWER_DEFAULT_THINKING_LEVEL;
  const review = normalizeReviewInput(execution.review);
  let completedCount = 0;
  const totalCount = review.tasks.length;
  const runGroupId = batch?.batchId ?? randomUUID();
  // Partial tool output is replaced repeatedly; retain the review context and task state for expanded views.
  const presentation = {
    targetTitle: snapshot.title,
    workspacePath: workspaceCwd,
    ...reviewerModels(execution.model, execution.taskModels),
    ...(review.sharedContext ? { sharedContext: review.sharedContext } : {}),
    ...(scope.paths?.length ? { scope } : {}),
    tasks: review.tasks,
    taskIds: review.tasks.map((task) => task.id),
  };
  const taskStates: Record<string, ReviewExecutionPartialTaskState> = Object.fromEntries(
    review.tasks.map((task) => [task.id, { status: "waiting" }]),
  );
  const progressDetails = () => ({
    ...presentation,
    taskStates: { ...taskStates },
    completedCount,
    totalCount,
  });
  emitUpdate(onUpdate, {
    content: [{ type: "text", text: "Reviewing frozen Review Workspace…" }],
    details: progressDetails(),
  });
  const { signal, finish } = reviewTaskGroup(execution.signal);
  const reviewerOptions = sharedReviewerOptions({ ...execution, signal }, runGroupId);
  // Only the embedded root file is known; headless Orientation still delivers indexed files.
  const knownInstructionPaths = instructionFiles?.root ? [instructionFiles.root.path] : [];
  return finish(
    review.tasks.map(async (task) => {
      const model = execution.taskModels?.get(task.id) ?? execution.model;
      const requestedThinkingLevel =
        execution.taskThinkingLevels?.get(task.id) ?? reviewerThinkingLevel;
      const { packetWorkspace, indexedInstructionPaths } = taskPacketWorkspace(execution, task);
      const packet =
        execution.verifications?.get(task.id)?.packet ??
        buildReviewPacket(snapshot, review, scope, task, model, packetWorkspace);
      const packetBytes = Buffer.byteLength(packet.prompt, "utf8");
      const startedAt = Date.now();
      const debugSummary = (
        taskResult: ReviewTaskResult,
        reviewerExtensionSetStatus: ReviewerExtensionSetStatus,
        instructionFileUsage?: InstructionFileUsage,
      ): void => {
        recordReviewTaskDebugSummary({
          taskId: task.id,
          mode: task.mode,
          targetTitle: snapshot.title,
          packetBytes,
          durationMs: Date.now() - startedAt,
          reviewerExtensionSetStatus,
          progress: taskStates[task.id].progress,
          result: taskResult,
          ...(instructionFileUsage ? { instructionFileUsage } : {}),
        });
      };
      taskStates[task.id] = { status: "running" };
      emitUpdate(onUpdate, {
        content: [{ type: "text", text: `Task ${task.id} started` }],
        details: progressDetails(),
      });
      const { reconciliationTargets: targets, accepted } = packetWorkspace;
      const reconciliation = targets && { targets, accepted };
      const pilotRecovery: ReviewerRecoveryObservation | undefined = execution.pilot
        ? {
            onSessionCreated: execution.pilot.reviewerSessionStarted,
            onReminderDelivered: execution.pilot.reminderDelivered,
          }
        : undefined;
      const onProgress = (progress: ReviewProgress) => {
        taskStates[task.id] = { status: "running", progress };
        emitUpdate(onUpdate, {
          content: [
            {
              type: "text",
              text: `Task ${task.id}: ${progress.turns} turns, ${progress.toolUses} tool uses${progress.tokens ? `, ${progress.tokens.total} tokens` : ""}`,
            },
          ],
          details: progressDetails(),
        });
      };
      const invocation = taskInvocation({
        execution,
        reviewerOptions: { ...reviewerOptions, model, requestedThinkingLevel },
        task,
        packet,
        packetWorkspace,
        ...(reconciliation ? { reconciliation } : {}),
        knownInstructionPaths,
        indexedInstructionPaths,
        onProgress,
      });
      try {
        const result = await measurePilotTask(execution.pilot, task.id, () =>
          pilotRecovery ? runReviewer(invocation, pilotRecovery) : runReviewer(invocation),
        );
        execution.onTaskContext?.(
          task.id,
          result.kind === "success" && !execution.secondOpinion ? result.context : undefined,
          result.interruption,
        );
        const taskResult = toTaskResult(task, packet.packetHash, result, reconciliation);
        debugSummary(taskResult, result.reviewerExtensionSetStatus, result.instructionFileUsage);
        taskStates[task.id] = { status: taskResult.status };
        completedCount++;
        const verb = taskResult.status === "completed" ? "complete" : taskResult.status;
        emitUpdate(onUpdate, {
          content: [
            { type: "text", text: `Task ${task.id} ${verb} (${completedCount} of ${totalCount})` },
          ],
          details: progressDetails(),
        });
        return settleReviewTask(execution, taskResult, pilotRecovery?.recovery);
      } catch {
        execution.onTaskContext?.(task.id, undefined);
        const taskResult = unexpectedTaskResult({
          task,
          packetHash: packet.packetHash,
          modelId: model.canonicalId,
          requestedThinkingLevel,
          effectiveThinkingLevel: clampReviewThinkingLevel(model.model, requestedThinkingLevel),
        });
        debugSummary(taskResult, "unobserved");
        taskStates[task.id] = { status: "failed" };
        completedCount++;
        emitUpdate(onUpdate, {
          content: [
            { type: "text", text: `Task ${task.id} failed (${completedCount} of ${totalCount})` },
          ],
          details: progressDetails(),
        });
        return settleReviewTask(execution, taskResult, pilotRecovery?.recovery);
      }
    }),
  );
}
