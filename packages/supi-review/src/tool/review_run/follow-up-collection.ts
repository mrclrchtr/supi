import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { DeliveryDecision, RunConversationTask } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewRunBatch } from "../../background/batch.ts";
import type { ReviewBatchOwner } from "../../background/owner.ts";
import type { ReviewStoredTaskResult } from "./checkpoint-types.ts";
import {
  assembleReviewStoredResults,
  type CompletedReviewOutcome,
  type ReviewCheckpointAssembly,
  withoutReviewCheckpoint,
} from "./result.ts";

/** Allocate identities before execution and share one immutable assembly across reads and deliveries. */
export function reviewBatchCheckpoints(
  assembly: ReviewCheckpointAssembly & {
    readonly conversationIds: ReadonlyMap<string, string>;
  },
) {
  let results: readonly ReviewStoredTaskResult[] | undefined;
  return {
    assembly,
    stored(outcome: CompletedReviewOutcome) {
      results ??= assembleReviewStoredResults(outcome, assembly);
      return results;
    },
  };
}

function payloadId(result: ReviewStoredTaskResult) {
  return result.checkpoint?.checkpointId ?? result.interruption?.resumeId ?? null;
}

/** Only a completed task or a failed resume with a replacement inspection holds a settled lock. */
export function reviewConversationTasks({ handle, data }: ReviewRunBatch): RunConversationTask[] {
  const checkpoints = data.checkpoints;
  if (!checkpoints) return [];
  const { conversationIds, capture, continuation } = checkpoints.assembly;
  const outcome = handle.outcome();
  const stored = outcome && checkpoints.stored(outcome);
  const results = handle.snapshot().results;
  return Array.from(conversationIds, ([taskId, conversationId]): RunConversationTask => {
    const task = { taskId, conversationId };
    if (handle.failure()) return { ...task, state: { kind: "free" } };
    const result = results.find((item) => item.taskId === taskId);
    if (!result) return { ...task, state: { kind: "running" } };
    const assembled = stored?.find((item) => item.taskId === taskId);
    const renewing =
      result.status === "failed" &&
      continuation?.resume &&
      (assembled ? assembled.interruption : capture.interruptions?.has(taskId));
    if (result.status !== "completed" && !renewing) return { ...task, state: { kind: "free" } };
    return {
      ...task,
      state: assembled
        ? { kind: "assembled", payloadId: payloadId(assembled) }
        : { kind: "unassembled" },
    };
  });
}

function deliveryResult(
  result: ReviewStoredTaskResult,
  decision: DeliveryDecision,
): ReviewStoredTaskResult {
  if (decision === "include") return result;
  const repeat = withoutReviewCheckpoint(result);
  if (result.interruption) {
    if (decision === "repeat" || (repeat.status !== "failed" && repeat.status !== "timeout"))
      return repeat;
    const { resumeId: _id, ...unavailable } = repeat;
    return {
      ...unavailable,
      resumeUnavailable:
        "This inspection is superseded or reserved by another call. Check pending and newer results before starting a fresh review.",
    };
  }
  if (decision === "superseded") return { ...repeat, superseded: true };
  if (decision === "repeat" && result.checkpoint)
    return { ...repeat, repeatedCheckpointId: result.checkpoint.checkpointId };
  return repeat;
}

/** Select checkpoint and interruption payloads for a foreground report or background collection. */
export function deliverReviewResults(
  conversations: ReviewBatchOwner["conversations"],
  batch: ReviewRunBatch,
  callId: string,
  branch: readonly SessionEntry[],
): readonly ReviewStoredTaskResult[] {
  const outcome = batch.handle.outcome();
  if (!outcome || !batch.data.checkpoints) throw new Error("Missing Review checkpoint assembly.");
  const results = batch.data.checkpoints.stored(outcome);
  const decisions = conversations.deliver({
    batch,
    callId,
    branch,
    payloads: results.flatMap((result) => {
      const source = result.checkpoint ?? result.interruption;
      if (!source) return [];
      return [
        {
          payloadId: "checkpointId" in source ? source.checkpointId : source.resumeId,
          conversationId: source.conversationId,
          parentCheckpointId: source.parentCheckpointId,
        },
      ];
    }),
  });
  return results.map((result) => {
    const id = payloadId(result);
    return id === null ? result : deliveryResult(result, decisions.get(id) ?? "omit");
  });
}
