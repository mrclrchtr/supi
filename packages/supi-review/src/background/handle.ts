import { randomUUID } from "node:crypto";
import type { RunBatchHandle } from "@mrclrchtr/supi-agent-runtime/api";
import { reviewerModels } from "../reviewer-models.ts";
import { clampReviewThinkingLevel, REVIEWER_DEFAULT_THINKING_LEVEL } from "../thinking.ts";
import type { CompletedReviewOutcome } from "../tool/review_run/result.ts";
import { unexpectedTaskResult } from "../tool/review_run/task-result.ts";
import {
  executePreparedReview,
  type PreparedReview,
  reviewBatchDetails,
} from "../tool/review_run/workflow.ts";
import type { ReviewBatchDetails, ReviewMode, ReviewTaskResult } from "../types.ts";

/** Identity of one Review Task in a Background Review. */
export interface ReviewBatchTask {
  readonly taskId: string;
  readonly mode: ReviewMode;
}

/** Runtime handle of one Background Review: its Reviewer Runs and their results. */
export interface ReviewBatchHandle extends RunBatchHandle<ReviewTaskResult> {
  readonly tasks: readonly ReviewBatchTask[];
  /** Settles with the complete Review after every task is terminal and the workspace is removed. */
  readonly result: Promise<CompletedReviewOutcome>;
  /** The complete Review, once {@link result} resolved. */
  outcome(): CompletedReviewOutcome | undefined;
  /** Why the Review ended without an outcome, once {@link result} rejected. */
  failure(): Error | undefined;
  /** Review details with the finished task results only, for a collection before completion. */
  partialDetails(): ReviewBatchDetails;
}

/** Session controls for one started Background Review. */
export interface StartReviewBatchOptions {
  /** Stops the Reviewer Sessions, like {@link ReviewBatchHandle.stop}; the session close signal. */
  readonly signal?: AbortSignal;
  /** Called with the batch ID each time a Review Task reaches its result. */
  onTaskResult(batchId: string, taskResult: ReviewTaskResult): void;
}

/**
 * Start the Reviewer Sessions of a prepared Review without waiting for them. The Review Workspace
 * is removed once every task is terminal, before `result` settles.
 */
export function startReviewBatch(
  prepared: PreparedReview,
  options: StartReviewBatchOptions,
): ReviewBatchHandle {
  const batchId = randomUUID();
  const tasks = prepared.review.tasks.map((task) => ({ taskId: task.id, mode: task.mode }));
  const runKeys = new Map(tasks.map((task) => [task.taskId, randomUUID()]));
  const finished = new Map<string, ReviewTaskResult>();
  const abort = new AbortController();
  const stopSignal = options.signal
    ? AbortSignal.any([abort.signal, options.signal])
    : abort.signal;
  let outcome: CompletedReviewOutcome | undefined;
  let failure: Error | undefined;
  let breakingOff = false;
  const result = executePreparedReview(prepared, {
    signal: stopSignal,
    onExecutionFailure: () => {
      breakingOff = true;
      abort.abort();
    },
    batch: {
      batchId,
      runKeys,
      onTaskResult: (taskResult) => {
        // A sibling can finish while Git is still releasing the workspace.
        if (breakingOff) return;
        finished.set(taskResult.taskId, taskResult);
        options.onTaskResult(batchId, taskResult);
      },
    },
  }).then(
    (completed) => {
      outcome = completed;
      return completed;
    },
    (error: unknown) => {
      failure = error instanceof Error ? error : new Error(String(error));
      settleUnfinished();
      throw failure;
    },
  );
  /** Close open tasks after a break-off, so the notice, claims and collection do not wait on them. */
  function settleUnfinished(): void {
    const { reviewerModel, taskModels, taskThinkingLevels, reviewerThinkingLevel } =
      prepared.request;
    for (const task of prepared.review.tasks) {
      if (finished.has(task.id)) continue;
      const model = taskModels?.get(task.id) ?? reviewerModel;
      const requestedThinkingLevel =
        taskThinkingLevels?.get(task.id) ??
        reviewerThinkingLevel ??
        REVIEWER_DEFAULT_THINKING_LEVEL;
      const taskResult = unexpectedTaskResult({
        task,
        packetHash: "",
        modelId: model.canonicalId,
        requestedThinkingLevel,
        effectiveThinkingLevel: clampReviewThinkingLevel(model.model, requestedThinkingLevel),
      });
      finished.set(task.id, taskResult);
      options.onTaskResult(batchId, taskResult);
    }
  }
  let stopping: Promise<void> | undefined;
  const results = () => tasks.flatMap((task) => finished.get(task.taskId) ?? []);
  const partialBase = {
    ...reviewBatchDetails(prepared, []),
    ...reviewerModels(prepared.request.reviewerModel, prepared.request.taskModels),
  };
  return {
    batchId,
    runKeys,
    tasks,
    result,
    outcome: () => outcome,
    failure: () => failure,
    partialDetails: () => ({ ...partialBase, results: results() }),
    snapshot: () => ({ results: results() }),
    stop: () => {
      if (!stopping) {
        abort.abort();
        stopping = result.then(
          () => undefined,
          () => undefined,
        );
      }
      return stopping;
    },
  };
}
