import type { AgentToolResult, SessionManager } from "@earendil-works/pi-coding-agent";
import type { BackgroundHarness, ControlledSdk } from "@mrclrchtr/supi-test-utils/background";
import { Value } from "typebox/value";
import { expect } from "vitest";
import { REVIEW_FEEDBACK_ENTRY_TYPE } from "../../src/feedback/records.ts";
import { createPiSessionBoundary } from "../../src/session-boundary.ts";
import { executeReviewFeedback } from "../../src/tool/review_feedback/execute.ts";
import {
  type ReviewFeedbackOutput,
  reviewFeedbackOutputSchema,
} from "../../src/tool/review_feedback/structured.ts";
import type { ReviewBatchDetails } from "../../src/types.ts";
import { finding, submitReview, task, waitForReviewers } from "./background-review.ts";

/** Reviewer finding with a unique title and optional description prefix for report tests. */
export function numberedFinding(index: number, detail = "") {
  return {
    ...finding,
    title: `Finding ${index}`,
    description: `${detail}Detail for finding ${index}.`,
  };
}

/** Feedback session boundary over a real parent SessionManager, as registration will bind it. */
export function feedbackSession(manager: SessionManager) {
  return createPiSessionBoundary(
    { appendEntry: (customType, data) => manager.appendCustomEntry(customType, data) },
    () => ({ sessionManager: manager }),
  );
}

/** Run one complete Foreground Review through the real extension harness. */
export async function foregroundResult(
  current: BackgroundHarness,
  sdk: ControlledSdk,
  submissions: Record<string, (typeof finding)[]>,
): Promise<AgentToolResult<Record<string, unknown>>> {
  const tasks = Object.keys(submissions).map((id) => task(id));
  const running = current.invoke("review_run", { mode: "foreground", tasks });
  await waitForReviewers(current, tasks.length, running);
  for (const [id, findings] of Object.entries(submissions)) {
    await submitReview(sdk, current, id, findings);
  }
  return await running;
}

/** Review details of one complete Foreground Review through the real extension harness. */
export async function foregroundReview(
  current: BackgroundHarness,
  sdk: ControlledSdk,
  submissions: Record<string, (typeof finding)[]>,
): Promise<ReviewBatchDetails> {
  const result = await foregroundResult(current, sdk, submissions);
  return result.details as unknown as ReviewBatchDetails;
}

/** Invoke the internal review_feedback execute function against the harness session. */
export async function submitFeedback(
  current: BackgroundHarness,
  params: unknown,
  manager = current.manager,
): Promise<AgentToolResult<Record<string, unknown>>> {
  const execute = executeReviewFeedback(feedbackSession(manager));
  return execute("feedback", params, undefined, undefined, current.ctx);
}

/** Persisted feedback record payloads on the manager's active branch. */
export function feedbackEntries(manager: SessionManager) {
  return manager
    .getBranch()
    .filter(
      (entry) =>
        entry.type === "custom" &&
        (entry as { customType?: unknown }).customType === REVIEW_FEEDBACK_ENTRY_TYPE,
    )
    .map((entry) => (entry as { data: unknown }).data);
}

/** Assert the result's structured output matches the registered wire contract. */
export function expectStructuredOutput(result: AgentToolResult<Record<string, unknown>>) {
  const output = result.structuredContent as ReviewFeedbackOutput;
  expect(Value.Check(reviewFeedbackOutputSchema, output)).toBe(true);
  expect(Value.Check(reviewFeedbackOutputSchema, JSON.parse(JSON.stringify(output)))).toBe(true);
  return output;
}
