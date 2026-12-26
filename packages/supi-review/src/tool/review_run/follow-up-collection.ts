import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ReviewStoredTaskResult } from "./checkpoint-types.ts";
import {
  consumptionId,
  type ReviewAdvanceClaim,
  type ReviewFollowUpClaims,
} from "./follow-up-claims.ts";
import {
  assembleReviewStoredResults,
  type CompletedReviewOutcome,
  type ReviewCheckpointAssembly,
  withoutReviewCheckpoint,
} from "./result.ts";

function repeatedResult(
  result: ReviewStoredTaskResult,
  checkpointId: string,
  target: { reusable: ReadonlySet<string>; superseded: ReadonlySet<string> },
): ReviewStoredTaskResult {
  const repeat = withoutReviewCheckpoint(result);
  if (target.superseded.has(checkpointId)) return { ...repeat, superseded: true };
  return target.reusable.has(checkpointId)
    ? { ...repeat, repeatedCheckpointId: checkpointId }
    : repeat;
}

function repeatedInterruption(
  result: ReviewStoredTaskResult,
  reusable: boolean,
): ReviewStoredTaskResult {
  const repeat = withoutReviewCheckpoint(result);
  if (reusable || (repeat.status !== "failed" && repeat.status !== "timeout")) return repeat;
  const { resumeId: _id, ...unavailable } = repeat;
  return {
    ...unavailable,
    resumeUnavailable:
      "This inspection is superseded or reserved by another call. Check pending and newer results before starting a fresh review.",
  };
}

function deliveryResult(
  input: {
    readonly followUpClaims: ReviewFollowUpClaims;
    readonly claimsByTask: Map<string, ReviewAdvanceClaim>;
  },
  target: {
    readonly collectionCallId: string;
    readonly branch: readonly SessionEntry[];
    readonly included: ReadonlySet<string>;
    readonly reusable: ReadonlySet<string>;
    readonly superseded: ReadonlySet<string>;
  },
  result: ReviewStoredTaskResult,
): ReviewStoredTaskResult {
  if (result.resumedFrom && !result.checkpoint && !result.interruption) {
    const id = consumptionId(result.resumedFrom);
    if (!target.included.has(id)) return withoutReviewCheckpoint(result);
    input.claimsByTask.get(result.taskId)?.checkpointDelivered(id);
    return result;
  }
  if (result.interruption) {
    const { resumeId } = result.interruption;
    if (!target.included.has(resumeId))
      return repeatedInterruption(result, target.reusable.has(resumeId));
    if (result.resumedFrom) input.claimsByTask.get(result.taskId)?.checkpointDelivered(resumeId);
    return result;
  }
  const checkpoint = result.checkpoint;
  if (!checkpoint) {
    input.claimsByTask.get(result.taskId)?.release();
    input.claimsByTask.delete(result.taskId);
    return result;
  }
  if (!target.included.has(checkpoint.checkpointId)) {
    return repeatedResult(result, checkpoint.checkpointId, target);
  }
  deliverBackgroundCheckpoint(
    input,
    {
      taskId: result.taskId,
      ...(result.conversationId ? { conversationId: result.conversationId } : {}),
      checkpointId: checkpoint.checkpointId,
    },
    target.collectionCallId,
    target.branch,
  );
  return result;
}

/** Prepare one background collection's stable results and checkpoint payload selections. */
export function prepareBackgroundCollection(input: {
  readonly assembly: ReviewCheckpointAssembly;
  readonly followUpClaims: ReviewFollowUpClaims;
  readonly claimsByTask: Map<string, ReviewAdvanceClaim>;
  readonly launchCallId: string;
}) {
  /** Per-batch cache keeps repeated collections on the same records without module state. */
  let cached:
    | {
        readonly outcome: CompletedReviewOutcome;
        readonly results: readonly ReviewStoredTaskResult[];
      }
    | undefined;
  return (
    collectionCallId: string,
    completed: CompletedReviewOutcome,
    branch: readonly SessionEntry[],
  ): readonly ReviewStoredTaskResult[] => {
    let results: readonly ReviewStoredTaskResult[];
    if (cached?.outcome === completed) {
      results = cached.results;
    } else {
      results = assembleReviewStoredResults(completed, input.assembly);
      cached = { outcome: completed, results };
    }
    const delivery = input.followUpClaims.prepareCheckpointDeliveries({
      callId: collectionCallId,
      launchCallId: input.launchCallId,
      checkpoints: results.flatMap((result) => {
        const { resumedFrom, interruption, checkpoint } = result;
        const resume = resumedFrom && input.assembly.continuation?.resume;
        const source = interruption ?? checkpoint ?? resume;
        if (!source) return [];
        const checkpointId =
          "checkpointId" in source
            ? source.checkpointId
            : interruption
              ? source.resumeId
              : consumptionId(source.resumeId);
        return [
          {
            checkpointId,
            conversationId: source.conversationId,
            parentCheckpointId: source.parentCheckpointId,
            resumedFrom,
          },
        ];
      }),
      branch,
    });
    const target = { collectionCallId, branch, ...delivery };
    return results.map((result) => deliveryResult(input, target, result));
  };
}

function deliverBackgroundCheckpoint(
  input: {
    readonly followUpClaims: ReviewFollowUpClaims;
    readonly claimsByTask: Map<string, ReviewAdvanceClaim>;
  },
  target: {
    readonly taskId: string;
    readonly conversationId?: string;
    readonly checkpointId: string;
  },
  collectionCallId: string,
  branch: readonly SessionEntry[],
): void {
  const existing = input.claimsByTask.get(target.taskId);
  if (existing) {
    existing.checkpointDelivered(target.checkpointId);
    return;
  }
  if (!target.conversationId) return;
  try {
    const created = input.followUpClaims.begin({
      conversationId: target.conversationId,
      callId: collectionCallId,
      branch,
      mode: "background",
    });
    created.taskSettled("completed");
    created.checkpointDelivered(target.checkpointId);
    input.claimsByTask.set(target.taskId, created);
  } catch {
    // Existing claims from an earlier collection of this task keep their own state.
  }
}
