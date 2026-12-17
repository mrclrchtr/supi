import type { SessionManager } from "@earendil-works/pi-coding-agent";
import type {
  BackgroundHarness,
  ControlledChild,
  ControlledSdk,
} from "@mrclrchtr/supi-test-utils/background";
import { controlledUsage } from "@mrclrchtr/supi-test-utils/background";
import { expect } from "vitest";
import { reviewerInputsForChild, task, waitForReviewerStartup } from "./background-review.ts";

/** Change Review Task builder shared by follow-up tests. */
export const changeTask = (id = "change") => task(id, "change");

/** State Review Task builder shared by follow-up tests. */
export const stateTask = (id = "state") => task(id, "state");

/**
 * Helpers bound to one test file's mocked Reviewer SDK. Later follow-up tests reuse them for
 * Reviewer creation, target inspection, submission, and checkpoint observation.
 */
export function createReviewFollowUpHelpers(sdk: ControlledSdk) {
  let messageCounter = 0;

  function appendMessage(child: ControlledChild, message: Record<string, unknown>): void {
    const manager = child.session.sessionManager as SessionManager;
    manager.appendMessage(message as never);
    child.session.messages = manager.buildSessionContext().messages;
  }

  function appendTool(
    child: ControlledChild,
    name: string,
    args: Record<string, unknown>,
    content: string,
  ): void {
    const id = `${name}-${++messageCounter}`;
    appendMessage(child, {
      role: "assistant",
      content: [{ type: "toolCall", id, name, arguments: args }],
      api: "openai-completions",
      provider: "test",
      model: "model",
      usage: controlledUsage,
      stopReason: "toolUse",
      timestamp: Date.now(),
    });
    appendMessage(child, {
      role: "toolResult",
      toolCallId: id,
      toolName: name,
      isError: false,
      content: [{ type: "text", text: content }],
      timestamp: Date.now(),
    });
  }

  function inspectTarget(child: ControlledChild, path = "tracked.txt", content = "frozen\n"): void {
    appendTool(child, "read", { path }, content);
  }

  // biome-ignore lint/complexity/useMaxParams: test helper mirrors submit_review fields.
  async function submit(
    child: ControlledChild,
    summary: string,
    findings: unknown[] = [],
    reconciliation?: unknown[],
    criteriaCoverage: unknown = { status: "complete" },
  ) {
    const { inputs } = reviewerInputsForChild(sdk, child);
    const tool = inputs.customTools.find((candidate) => candidate.name === "submit_review");
    if (!tool) throw new Error("Missing submit_review.");
    return tool.execute(
      `submit-${++messageCounter}`,
      {
        summary,
        findings,
        criteriaCoverage,
        ...(reconciliation !== undefined ? { reconciliation } : {}),
      } as never,
      undefined,
      undefined,
      undefined as never,
    );
  }

  // biome-ignore lint/complexity/useMaxParams: test helper mirrors submit_review fields.
  async function submitSuccess(
    child: ControlledChild,
    summary = "Reviewed.",
    findings: unknown[] = [],
    reconciliation?: unknown[],
    criteriaCoverage: unknown = { status: "complete" },
  ) {
    const result = await submit(child, summary, findings, reconciliation, criteriaCoverage);
    expect(result).toMatchObject({ details: { summary } });
    child.finish(summary);
  }

  // An older session can still be streaming during its retrospective.
  function waitForChild(current: BackgroundHarness, index: number, pending?: Promise<unknown>) {
    return waitForReviewerStartup(() => {
      expect(current.children).toHaveLength(index + 1);
      const child = current.children[index];
      if (!child) throw new Error(`Missing child ${index}.`);
      expect(child.session.isStreaming).toBe(true);
      return child;
    }, pending);
  }

  async function startReview(
    current: BackgroundHarness,
    params: Record<string, unknown>,
    childIndex: number,
  ) {
    const pending = current.invoke("review_run", { mode: "foreground", ...params });
    return { pending, child: await waitForChild(current, childIndex, pending) };
  }

  function resultsOf(result: { details?: unknown }) {
    return (result.details as { results: Array<Record<string, unknown>> }).results;
  }

  function reviewRunEntries(current: BackgroundHarness) {
    return current.manager
      .getBranch()
      .filter(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolName === "review_run",
      );
  }

  return {
    waitForChild,
    appendMessage,
    appendTool,
    inspectTarget,
    submit,
    submitSuccess,
    startReview,
    resultsOf,
    reviewRunEntries,
  };
}
