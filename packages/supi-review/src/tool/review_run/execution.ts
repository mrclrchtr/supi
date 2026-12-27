import { randomUUID } from "node:crypto";
import { measurePilotTask } from "../../pilot/measure.ts";
import type { ReviewPilotRecoveryObservation } from "../../pilot/records.ts";
import type { ReviewReconciliationContext } from "../../reconciliation-types.ts";
import { normalizeReviewInput } from "../../review-input.ts";
import type { ReviewerModels } from "../../reviewer-models.ts";
import { instructionFilesForMode } from "../../target/instruction-files.ts";
import { buildReviewPacket, type ReviewPacketWorkspace } from "../../target/packet.ts";
import {
  clampReviewThinkingLevel,
  REVIEWER_DEFAULT_THINKING_LEVEL,
  type ReviewThinkingLevel,
} from "../../thinking.ts";
import type {
  ReviewBatchDetails,
  ReviewerExtensionSetStatus,
  ReviewerInvocation,
  ReviewModelSelection,
  ReviewProgress,
  ReviewScope,
  ReviewTask,
  ReviewTaskResult,
} from "../../types.ts";
import type { ReviewContextCapture } from "./checkpoint-types.ts";
import { recordReviewTaskDebugSummary } from "./debug-summary.ts";
import { createExecutionProgress } from "./execution-progress.ts";
import type { InstructionFileUsage } from "./instruction-usage.ts";
import { type ReviewerRecoveryObservation, runReviewer } from "./runner.ts";
import { applyTaskCriteriaChanges } from "./task-criteria.ts";
import { reviewTaskGroup } from "./task-group.ts";
import { reconciliationInput, toTaskResult, unexpectedTaskResult } from "./task-result.ts";
import type { ExecutePreparedReviewControl, PreparedReview } from "./workflow.ts";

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

function contextCapture({ request }: PreparedReview): ReviewContextCapture | undefined {
  const { capture, secondOpinion, projectTrusted } = request;
  if (!capture || (secondOpinion && !projectTrusted)) return;
  return (taskId, context, interruption) => {
    capture.taskContexts ??= new Map();
    capture.taskContexts.set(taskId, context);
    if (interruption) {
      capture.interruptions ??= new Map();
      capture.interruptions.set(taskId, interruption);
    }
  };
}

function sharedReviewerOptions(execution: PreparedReview, runGroupId: string, signal: AbortSignal) {
  const { authorizedAuxiliaryModels, dependencyBootstrapConfigured, request, workspace } =
    execution;
  const {
    reviewerWebTools,
    recoveryModel,
    recoveryModelId,
    registry,
    auditStore,
    secondOpinion,
    providerAuthority,
    projectTrusted,
  } = request;
  return {
    cwd: workspace.cwd,
    secondOpinion,
    providerAuthority,
    projectTrusted,
    snapshot: execution.snapshot,
    reviewerCodemodeEnabled: request.reviewerCodemodeEnabled ?? false,
    ...(authorizedAuxiliaryModels ? { authorizedAuxiliaryModels } : {}),
    reviewerWebTools,
    recoveryModel,
    recoveryModelId,
    registry,
    audit: auditStore ? { store: auditStore, workspaceReceipt: workspace.receipt } : undefined,
    dependencyBootstrapConfigured,
    inspectionConfig: execution.inspectionConfig,
    signal,
    runGroupId,
  };
}

/** Workspace facts for one task's packet, with the instruction files its Review Mode carries. */
function taskPacketWorkspace(
  execution: PreparedReview,
  task: ReviewTask,
): { packetWorkspace: ReviewPacketWorkspace; indexedInstructionPaths: string[] } {
  const {
    workspace: { targetDiff },
    instructionFiles,
  } = execution;
  const files = instructionFiles ? instructionFilesForMode(instructionFiles, task.mode) : undefined;
  const continuation = execution.request.continuation?.tasks.get(task.id);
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
      ...(execution.request.continuation ? { sharedContextPreserved: true } : {}),
    },
    indexedInstructionPaths: files?.indexed.map((file) => file.path) ?? [],
  };
}

function taskInvocation(input: {
  readonly execution: PreparedReview;
  readonly captureContext: boolean;
  readonly batch?: ReviewExecutionBatch;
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
  const resume = execution.request.continuation?.resume?.inspection;
  return {
    ...reviewerOptions,
    verification,
    verificationDelta: verification?.invocation.verificationDelta,
    task,
    prompt: packet.prompt,
    resume,
    context: resume?.context ?? execution.request.continuation?.tasks.get(task.id)?.baseContext,
    ...reconciliationInput(reconciliation),
    ...(input.captureContext ? { captureContext: true } : {}),
    packetContainsTarget: packet.packetContainsTarget,
    targetDiffPath: task.mode === "change" ? packetWorkspace.targetDiff?.path : undefined,
    packetHash: packet.packetHash,
    ...(knownInstructionPaths.length > 0 ? { knownInstructionPaths } : {}),
    ...(indexedInstructionPaths.length > 0 ? { indexedInstructionPaths } : {}),
    runKey: input.batch?.runKeys.get(task.id),
    onProgress,
  };
}

function settleReviewTask(
  execution: PreparedReview,
  batch: ReviewExecutionBatch | undefined,
  taskResult: ReviewTaskResult,
  recovery?: ReviewPilotRecoveryObservation,
): ReviewTaskResult {
  applyTaskCriteriaChanges(execution, taskResult);
  try {
    batch?.onTaskResult?.(taskResult);
  } catch {
    // Result observers cannot change review execution semantics.
  }
  execution.pilot?.taskObserved(taskResult, recovery);
  return taskResult;
}

/** Run all caller-defined tasks concurrently against one already-frozen Review Workspace. */
export async function executeReviewTasks(
  execution: PreparedReview,
  control: ExecutePreparedReviewControl,
): Promise<ReviewTaskResult[]> {
  const { snapshot, scope, instructionFiles, request } = execution;
  const { batch } = control;
  const onTaskContext = contextCapture(execution);
  const reviewerThinkingLevel = request.reviewerThinkingLevel ?? REVIEWER_DEFAULT_THINKING_LEVEL;
  const review = normalizeReviewInput(execution.review);
  const runGroupId = batch?.batchId ?? randomUUID();
  const progress = createExecutionProgress(execution, review, control.onUpdate);
  progress.start();
  const { signal, finish } = reviewTaskGroup(control.signal);
  const reviewerOptions = sharedReviewerOptions(execution, runGroupId, signal);
  // Only the embedded root file is known; headless Orientation still delivers indexed files.
  const knownInstructionPaths = instructionFiles?.root ? [instructionFiles.root.path] : [];
  return finish(
    review.tasks.map(async (task) => {
      const model = request.taskModels?.get(task.id) ?? request.reviewerModel;
      const requestedThinkingLevel =
        request.taskThinkingLevels?.get(task.id) ?? reviewerThinkingLevel;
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
          progress: progress.latest(task.id),
          result: taskResult,
          ...(instructionFileUsage ? { instructionFileUsage } : {}),
        });
      };
      progress.taskStarted(task.id);
      const { reconciliationTargets: targets, accepted } = packetWorkspace;
      const reconciliation = targets && { targets, accepted };
      const pilotRecovery: ReviewerRecoveryObservation | undefined = execution.pilot
        ? {
            onSessionCreated: execution.pilot.reviewerSessionStarted,
            onReminderDelivered: execution.pilot.reminderDelivered,
          }
        : undefined;
      const invocation = taskInvocation({
        batch,
        captureContext: Boolean(onTaskContext),
        execution,
        reviewerOptions: { ...reviewerOptions, model, requestedThinkingLevel },
        task,
        packet,
        packetWorkspace,
        ...(reconciliation ? { reconciliation } : {}),
        knownInstructionPaths,
        indexedInstructionPaths,
        onProgress: (update) => progress.taskProgress(task.id, update),
      });
      const settle = (result: ReviewTaskResult) => {
        progress.taskSettled(result);
        return settleReviewTask(execution, batch, result, pilotRecovery?.recovery);
      };
      try {
        const result = await measurePilotTask(execution.pilot, task.id, () =>
          pilotRecovery ? runReviewer(invocation, pilotRecovery) : runReviewer(invocation),
        );
        onTaskContext?.(
          task.id,
          result.kind === "success" && !request.secondOpinion ? result.context : undefined,
          result.interruption,
        );
        const taskResult = toTaskResult(task, packet.packetHash, result, reconciliation);
        debugSummary(taskResult, result.reviewerExtensionSetStatus, result.instructionFileUsage);
        return settle(taskResult);
      } catch {
        onTaskContext?.(task.id, undefined);
        const taskResult = unexpectedTaskResult({
          task,
          packetHash: packet.packetHash,
          modelId: model.canonicalId,
          requestedThinkingLevel,
          effectiveThinkingLevel: clampReviewThinkingLevel(model.model, requestedThinkingLevel),
        });
        debugSummary(taskResult, "unobserved");
        return settle(taskResult);
      }
    }),
  );
}
