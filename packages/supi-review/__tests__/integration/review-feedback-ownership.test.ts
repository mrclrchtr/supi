import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import { createPiSessionBoundary } from "../../src/session-boundary.ts";
import { executeReviewFeedback } from "../../src/tool/review_feedback/execute.ts";
import { buildRunResult } from "../../src/tool/review_run/result.ts";
import type { ReviewBatchDetails } from "../../src/types.ts";
import {
  reviewHarness,
  submitReview,
  task,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import {
  expectStructuredOutput,
  feedbackEntries,
  feedbackSession,
  foregroundReview,
  numberedFinding,
  submitFeedback,
} from "../helpers/review-feedback.ts";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));

vi.setConfig({ testTimeout: 30_000 });

let harness: BackgroundHarness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("review_feedback ownership and delivery", () => {
  it("isolates branches and replacement sessions and tolerates persistence failures", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const manager = current.manager;
    const before = manager.appendMessage({ role: "user", content: "Before", timestamp: 1 });
    const details = await foregroundReview(current, sdk, { alpha: [numberedFinding(0)] });
    const leaf = manager.getLeafId();
    if (!leaf) throw new Error("Missing leaf.");
    const params = {
      executionId: details.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    };

    manager.branch(before);
    const offBranch = await submitFeedback(current, params);
    expect(offBranch.isError).toBe(true);
    expect(expectStructuredOutput(offBranch)).toMatchObject({
      outcome: "unavailable",
      unavailableReason: "report-not-found",
    });
    expect(feedbackEntries(manager)).toEqual([]);

    manager.branch(leaf);
    const replacement = SessionManager.inMemory(manager.getCwd());
    const appendReplacement = vi.fn((customType: string, data: unknown) => {
      replacement.appendCustomEntry(customType, data);
    });
    const replacementSession = createPiSessionBoundary({ appendEntry: appendReplacement }, () => ({
      sessionManager: replacement,
    }));
    const replaced = await executeReviewFeedback(replacementSession)(
      "call",
      params,
      undefined,
      undefined,
      current.ctx,
    );
    expect(replaced.isError).toBe(true);
    expect(expectStructuredOutput(replaced).unavailableReason).toBe("report-not-found");
    expect(appendReplacement).not.toHaveBeenCalled();

    let ids = 0;
    const appendOwner = vi.fn();
    const changingOwner = {
      sessionId: () => (++ids === 1 ? "owner-session" : "replacement-session"),
      branch: () => manager.getBranch(),
      appendEntry: appendOwner,
    };
    const changed = await executeReviewFeedback(changingOwner)(
      "call",
      params,
      undefined,
      undefined,
      current.ctx,
    );
    expect(changed.isError).toBe(true);
    expect(expectStructuredOutput(changed).unavailableReason).toBe("ownership-changed");
    expect(appendOwner).not.toHaveBeenCalled();

    const base = feedbackSession(manager);
    let failNext = true;
    const flakySession = {
      ...base,
      appendEntry: (customType: string, data: unknown) => {
        if (failNext) {
          failNext = false;
          throw new Error("Session storage unavailable.");
        }
        base.appendEntry(customType, data);
      },
    };
    const failed = await executeReviewFeedback(flakySession)(
      "call",
      params,
      undefined,
      undefined,
      current.ctx,
    );
    expect(failed.isError).toBe(true);
    expect(expectStructuredOutput(failed).unavailableReason).toBe("persistence-failed");
    expect(feedbackEntries(manager)).toEqual([]);
    const retried = await executeReviewFeedback(flakySession)(
      "call",
      params,
      undefined,
      undefined,
      current.ctx,
    );
    expect(retried.isError).toBeUndefined();
    expect(feedbackEntries(manager)).toHaveLength(1);

    const withoutModel = await executeReviewFeedback(feedbackSession(manager))(
      "call",
      {
        executionId: details.executionId,
        assessments: [
          { taskId: "alpha", findingPosition: 0, correctness: "refuted", relevance: "relevant" },
        ],
      },
      undefined,
      undefined,
      { ...current.ctx, model: undefined },
    );
    expect(withoutModel.isError).toBeUndefined();
    const entries = feedbackEntries(manager);
    expect(entries).toHaveLength(2);
    expect(entries[1]).not.toHaveProperty("assessingModelId");
  });

  it("rejects feedback on a foreign branch and omits the unavailable feedback request", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {}, persistentParent: true });
    const current = harness;
    const manager = current.manager;
    const cwd = current.ctx.cwd;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    const details = started.details as { batchId: string; executionId?: string };
    const executionId = details.executionId;
    if (typeof executionId !== "string") throw new Error("Missing Review identity.");
    const launchId = manager
      .getBranch()
      .find((entry) => entry.type === "message" && entry.message.role === "assistant")?.id;
    if (!launchId) throw new Error("Missing launch entry.");
    await waitForReviewers(current, 1);
    await submitReview(sdk, current, "alpha", [numberedFinding(0)]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    const owningLeaf = manager.getLeafId();
    if (!owningLeaf) throw new Error("Missing owning branch leaf.");

    manager.branch(launchId);
    const foreignCollection = await current.invoke("agent_result", { batchId: details.batchId });
    expect(foreignCollection.details).toMatchObject({ complete: true, executionId });
    expect(text(foreignCollection)).toContain(`Review ID: ${executionId}`);
    expect(text(foreignCollection)).toContain("The configured Post-Review Policy is `verify`");
    expect(text(foreignCollection)).not.toContain("review_feedback");
    const rejected = await submitFeedback(current, {
      executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    });
    expect(rejected.isError).toBe(true);
    expect(expectStructuredOutput(rejected)).toMatchObject({
      outcome: "unavailable",
      unavailableReason: "ownership-changed",
    });
    expect(feedbackEntries(manager)).toEqual([]);

    manager.branch(owningLeaf);
    const ownedCollection = await current.invoke("agent_result", { batchId: details.batchId });
    expect(text(ownedCollection)).toContain("review_feedback");
    const recorded = await submitFeedback(current, {
      executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    });
    expect(recorded.isError).toBeUndefined();
    expect(feedbackEntries(manager)).toHaveLength(1);

    const report = readReviewPilotReport({ sessionsDir: join(cwd, "sessions") });
    expect(report.tasks.assessments).toMatchObject({ reported: 1, confirmed: 1, missing: 0 });
    expect(report.tasks.usefulness).toMatchObject({ hits: 1, reviews: 1 });
  });

  it("accepts feedback only once the complete Background report is available", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    const batchId = (started.details as { batchId: string }).batchId;
    await waitForReviewers(current, 2);
    await submitReview(sdk, current, "alpha", [numberedFinding(0)]);
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());
    const partial = await current.invoke("agent_result", { batchId });
    const executionId = (partial.details as { executionId: string }).executionId;

    const whilePartial = await submitFeedback(current, {
      executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    });
    expect(whilePartial.isError).toBe(true);
    expect(expectStructuredOutput(whilePartial)).toMatchObject({
      outcome: "unavailable",
      unavailableReason: "report-incomplete",
    });
    const partialMessage = text(whilePartial);
    expect(partialMessage).toContain("partial collection");
    expect(partialMessage).toContain("if it is still available");
    expect(partialMessage).not.toContain("Collect the complete report first");
    expect(feedbackEntries(current.manager)).toEqual([]);

    await submitReview(sdk, current, "beta", [numberedFinding(1)]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    const unknownReview = await submitFeedback(current, {
      executionId: "unknown-review",
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    });
    expect(expectStructuredOutput(unknownReview)).toMatchObject({
      outcome: "unavailable",
      unavailableReason: "report-not-found",
    });

    const complete = await current.invoke("agent_result", { batchId });
    expect((complete.details as { complete?: boolean }).complete).toBe(true);
    const recorded = await submitFeedback(current, {
      executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        { taskId: "beta", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    });
    expect(recorded.isError).toBeUndefined();
    expect(expectStructuredOutput(recorded).missing).toEqual([]);
    expect(feedbackEntries(current.manager)).toHaveLength(1);
    expect(text(complete)).toContain(`Review ID: ${executionId}`);
  });

  it("rejects references to a failed task and keeps the report and later work usable", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    const batchId = (started.details as { batchId: string }).batchId;
    await waitForReviewers(current, 2);
    await submitReview(sdk, current, "alpha", [numberedFinding(0)]);
    current.child("beta").fail();
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    const collected = await current.invoke("agent_result", { batchId, wait: true });
    const details = collected.details as unknown as ReviewBatchDetails;
    expect(text(collected)).toMatch(/## beta\n[^#]*Status: failed/);
    expect(text(collected)).not.toContain("[beta#");
    const executionId = details.executionId;
    expect(typeof executionId).toBe("string");
    if (typeof executionId !== "string") throw new Error("Missing Review identity.");
    const withRequest = buildRunResult({ kind: "completed", details }, "verify", current.ctx.cwd);
    expect(text(withRequest)).toContain("review_feedback");
    expect(text(withRequest)).toContain(`Review ID: ${executionId}`);
    expect(text(withRequest)).toContain(JSON.stringify(executionId));
    expect(text(withRequest)).not.toContain("[beta#");

    const result = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        { taskId: "beta", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    });
    expect(result.isError).toBe(true);
    const output = expectStructuredOutput(result);
    expect(output.recorded).toEqual([
      { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
    ]);
    expect(output.rejected).toEqual([
      { taskId: "beta", findingPosition: 0, field: "finding", reason: "unknown" },
    ]);
    expect(output.missing).toEqual([]);
    expect(feedbackEntries(current.manager)).toHaveLength(1);

    const correction = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "refuted", relevance: "relevant" },
      ],
    });
    expect(correction.isError).toBeUndefined();
    expect(feedbackEntries(current.manager)).toHaveLength(2);
  });

  it("accepts finding references from the spilled part of a long report", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const longFindings = Array.from({ length: 8 }, (_, index) =>
      numberedFinding(index, "detail ".repeat(1_000)),
    );
    const details = await foregroundReview(current, sdk, { alpha: longFindings });
    expect(
      (details as ReviewBatchDetails & { output: { truncated: boolean } }).output.truncated,
    ).toBe(true);
    const result = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        {
          taskId: "alpha",
          findingPosition: 7,
          correctness: "confirmed",
          relevance: "relevant",
        },
      ],
    });
    expect(result.isError).toBeUndefined();
    const output = expectStructuredOutput(result);
    expect(output.recorded).toEqual([
      { taskId: "alpha", findingPosition: 7, correctness: "confirmed", relevance: "relevant" },
    ]);
    expect(output.missing).toHaveLength(7);
    expect(output.missing).not.toContainEqual({ taskId: "alpha", findingPosition: 7 });
  });
});
