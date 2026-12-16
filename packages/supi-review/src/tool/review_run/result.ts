import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import type { ReviewBatchHandle } from "../../background/handle.ts";
import type { PostReviewPolicy } from "../../config.ts";
import type {
  ReviewBatchDetails,
  ReviewMode,
  ReviewReportReference,
  ReviewWorkspaceReceipt,
} from "../../types.ts";
import { createReviewReport } from "../review-report.ts";
import {
  formatReviewBatch,
  formatWorkspaceReceipt,
  type ReviewBatchFormatOptions,
} from "./format.ts";
import { withPostReviewInstruction } from "./post-policy.ts";
import type { PreparedReview, runReview } from "./workflow.ts";

/** Completed variant of the review_run workflow outcome. */
export type CompletedReviewOutcome = Extract<
  Awaited<ReturnType<typeof runReview>>,
  { kind: "completed" }
>;

export type ReviewRunResultDetails = ReviewBatchDetails & { output: ReviewReportReference };

/** Presentation and feedback options of one assembled Review result. */
export interface ReviewRunResultOptions extends ReviewBatchFormatOptions {
  /** Whether the containing session branch owns the measured Review for feedback. */
  readonly feedbackAvailable?: boolean;
}

/**
 * Bound the full batch report, spilling a long one, and assemble the model-facing result.
 * `cwd` is the session working directory, recorded with a failed spill write.
 */
export function buildRunResult(
  outcome: CompletedReviewOutcome,
  postReviewPolicy: PostReviewPolicy,
  cwd: string,
  format: ReviewRunResultOptions = {},
): AgentToolResult<ReviewRunResultDetails> {
  const { feedbackAvailable, ...formatOptions } = format;
  const output = createReviewReport(formatReviewBatch(outcome.details, formatOptions), cwd);
  const text = withPostReviewInstruction(output.text, postReviewPolicy, outcome.details, {
    output: output.reference,
    ...(feedbackAvailable === undefined ? {} : { feedbackAvailable }),
  });
  return {
    content: [{ type: "text", text }],
    details: { ...outcome.details, output: output.reference },
    ...(outcome.usage ? { usage: outcome.usage } : {}),
  };
}

/** Details of a Background Review start result; the renderer reads them back. */
export interface BackgroundStartDetails {
  mode: "background";
  batchId: string;
  /** Stable execution identity of an opted-in measured Review; absent when unmeasured. */
  executionId?: string;
  targetTitle?: string;
  tasks?: Array<{ taskId: string; mode: ReviewMode; status: "running" }>;
  workspaceReceipt?: ReviewWorkspaceReceipt;
}

/** Whether review_run result details describe a Background Review start. */
export function isBackgroundStart(details: unknown): details is BackgroundStartDetails {
  return (
    typeof details === "object" &&
    details !== null &&
    (details as { mode?: unknown }).mode === "background" &&
    typeof (details as { batchId?: unknown }).batchId === "string"
  );
}

/** Start result of a Background Review: handle, tasks, and receipt, without findings or Usage. */
export function buildBackgroundStartResult(
  handle: ReviewBatchHandle,
  prepared: PreparedReview,
): AgentToolResult<BackgroundStartDetails> {
  const tasks = handle.tasks.map((task) => ({ ...task, status: "running" as const }));
  const text = [
    `Background Review started: batch ${handle.batchId}.`,
    `Target: ${prepared.snapshot.title}`,
    formatWorkspaceReceipt(prepared.workspace.receipt),
    `Tasks: ${tasks.map((task) => `${task.taskId} (${task.mode}, running)`).join(", ")}`,
    `One Completion Notice follows when every Review Task is terminal. Then collect the report with agent_result ${JSON.stringify({ batchId: handle.batchId })}; do not poll.`,
  ].join("\n");
  return {
    content: [{ type: "text", text }],
    details: {
      mode: "background",
      batchId: handle.batchId,
      ...(prepared.pilot ? { executionId: prepared.pilot.executionId } : {}),
      targetTitle: prepared.snapshot.title,
      tasks,
      workspaceReceipt: prepared.workspace.receipt,
    },
  };
}
