import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { reviewBatchToolResult } from "../../review-session-entry.ts";
import { sha256 } from "../../target/hash.ts";
import { AGENT_RESULT_TOOL_NAME, REVIEW_RUN_TOOL_NAME } from "../names.ts";
import { REVIEW_CONVERSATION_PREFIX, stableJson } from "./checkpoint.ts";
import { requiresFullReview } from "./checkpoint-carry.ts";
import type { ReviewStoredTaskResult } from "./checkpoint-types.ts";
import type { ParsedRunReviewInput, RunReviewTaskSelection } from "./input-schema.ts";
import { isRecord } from "./submission-fields.ts";

/** Distinct from conversation, replay and inspection resume identifiers. */
export const FIX_CHECK_PREFIX = "fixcheck-";

/** Only fix checks can keep using the advanced pin. */
export function needsFreshAssessment(result: ReviewStoredTaskResult) {
  return result.rebasedVerification === true;
}

/** Snapshot eligibility shared by the per-task hint and the complete report. */
export function verificationBarrier(result: ReviewStoredTaskResult): string | undefined {
  if (result.status !== "completed") return result.status;
  if (result.mode !== "change") return "state tasks require a full assessment";
  if (result.superseded) return "checkpoint superseded; use the latest task result";
  if (requiresFullReview(result)) return "full review required";
  if (result.checkpointUnavailable)
    return `checkpoint unavailable (${result.checkpointUnavailable})`;
  if (!result.matchesCommit) return "no exact predecessor commit";
  return undefined;
}

/** The mapping lives in private details.results, not in public report fields. */
function pointers(results: readonly unknown[]) {
  return results.map((result) => {
    if (!isRecord(result)) return undefined;
    const { taskId, conversationId, checkpoint, repeatedCheckpointId } = result;
    const checkpointId = isRecord(checkpoint) ? checkpoint.checkpointId : repeatedCheckpointId;
    if (
      typeof taskId !== "string" ||
      typeof conversationId !== "string" ||
      typeof checkpointId !== "string"
    )
      return undefined;
    return { taskId, conversationId, checkpointId };
  });
}

function handle(tasks: ReturnType<typeof pointers>) {
  return FIX_CHECK_PREFIX + sha256(stableJson(tasks));
}

/** Never offer a subset. Repeated deliveries bind to the same original checkpoint IDs. */
export function verificationOffer(results: readonly ReviewStoredTaskResult[]) {
  const tasks = pointers(results);
  for (const [index, result] of results.entries()) {
    const reason = verificationBarrier(result) ?? (!tasks[index] && "checkpoint unavailable");
    if (reason) return { verificationUnavailable: `${result.taskId}: ${reason}` };
  }
  return { followUpId: handle(tasks) };
}

function savedTasks(branch: readonly SessionEntry[], id: string) {
  if (id.startsWith(REVIEW_CONVERSATION_PREFIX))
    throw new Error("Use conversationId for an individual Review conversation, not followUpId.");
  if (!id.startsWith(FIX_CHECK_PREFIX))
    throw new Error(
      "Expected a fixcheck- followUpId from a completed Review, not a replay or other ID.",
    );
  for (const entry of branch) {
    const result = reviewBatchToolResult(entry);
    if (!result || result.isError || result.details.followUpId !== id) continue;
    if (
      result.toolName !== REVIEW_RUN_TOOL_NAME &&
      !(result.toolName === AGENT_RESULT_TOOL_NAME && result.details.complete === true)
    )
      continue;
    const tasks = pointers(result.details.results);
    if (!tasks.length || tasks.some((task) => !task) || handle(tasks) !== id)
      throw new Error("Invalid saved Fix Verification mapping.");
    // Resuming one interrupted inspection never reassembles the original full batch.
    return {
      tasks,
      wholeBatch:
        !("resumeInfo" in result.details) &&
        !result.details.results.some((item) => isRecord(item) && item.resumedFrom !== undefined),
    };
  }
  throw new Error("Unknown or off-branch Fix Verification followUpId.");
}

/** Expand only the caller's exact saved report before normal selection and claim checks. */
export function expandVerification(
  input: ParsedRunReviewInput,
  branch: readonly SessionEntry[],
): ParsedRunReviewInput & { wholeBatch?: boolean } {
  if (!input.batchVerification) return input;
  const { followUpId, dispositions = [] } = input.batchVerification;
  const { tasks: saved, wholeBatch } = savedTasks(branch, followUpId.trim());
  for (const { taskId } of dispositions) {
    if (!saved.some((task) => task?.taskId === taskId))
      throw new Error(`Unknown Fix Verification taskId: ${taskId}.`);
  }
  const tasks = saved.map((task): RunReviewTaskSelection => {
    if (!task) throw new Error("Missing saved Fix Verification checkpoint.");
    return {
      kind: "verification",
      conversationId: task.conversationId,
      expected: task,
      verification: {
        dispositions: dispositions.flatMap(({ taskId, ...claim }) =>
          taskId === task.taskId ? [claim] : [],
        ),
      },
    };
  });
  return { ...input, batchVerification: undefined, tasks, wholeBatch };
}
