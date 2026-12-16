import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import agentExtension from "@mrclrchtr/supi-agent/extension";
import { getAgentRunRegistry } from "@mrclrchtr/supi-agent-runtime/api";
import {
  configureDebugRegistry,
  getDebugEvents,
  subscribeDebugPersistence,
} from "@mrclrchtr/supi-core/debug";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ReviewHarnessExtras,
  reviewerInputsForChild,
  reviewHarness,
  text,
} from "../helpers/background-review.ts";
import { reviewWorktrees } from "../helpers/git.ts";
import { createReviewFollowUpHelpers, stateTask } from "../helpers/review-follow-up.ts";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));

vi.setConfig({ testTimeout: 30_000 });

let harness: BackgroundHarness | undefined;
let detach: (() => void) | undefined;
afterEach(async () => {
  detach?.();
  detach = undefined;
  await harness?.close();
  harness = undefined;
  configureDebugRegistry({ enabled: false, agentRunRetrospectivesEnabled: false });
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const {
  appendTool,
  childAt,
  inspectTarget,
  resultsOf,
  reviewRunEntries,
  startReview,
  submit,
  submitSuccess,
} = createReviewFollowUpHelpers(sdk);

async function startHarness(options: ReviewHarnessExtras = {}): Promise<BackgroundHarness> {
  harness = await reviewHarness(sdk, {}, options);
  return harness;
}

describe("Review Follow-ups", () => {
  it("continues a foreground state Review from the latest checkout in a new disposable workspace", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child, "tracked.txt", "frozen\n");
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const freshResults = resultsOf(fresh);
    const conversationId = freshResults[0]?.conversationId as string;
    const firstCheckpoint = freshResults[0]?.checkpoint as {
      checkpointId: string;
      parentCheckpointId: string | null;
    };
    expect(conversationId).toMatch(/^review-/);
    expect(firstCheckpoint).toMatchObject({ parentCheckpointId: null });
    expect(text(fresh)).toContain("FIRST REVIEW");
    expect(text(fresh)).toContain(`Conversation: ${conversationId}`);
    expect(JSON.stringify(fresh.content)).not.toContain("frozen");
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
    const firstWorkspace = reviewerInputsForChild(sdk, first.child).inputs.cwd;
    const originalEntry = reviewRunEntries(current).at(-1);
    if (originalEntry?.type !== "message" || originalEntry.message.role !== "toolResult") {
      throw new Error("Missing stored Review result.");
    }
    const originalDetails = JSON.stringify(originalEntry.message.details);

    writeFileSync(join(current.ctx.cwd, "tracked.txt"), "export const marker = 2;\n");
    const second = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const secondWorkspace = reviewerInputsForChild(sdk, second.child).inputs.cwd;
    expect(secondWorkspace).not.toBe(firstWorkspace);
    expect(readFileSync(join(secondWorkspace, "tracked.txt"), "utf8")).toContain("marker = 2");
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(1);
    const restored = JSON.stringify(second.child.session.sessionManager.getEntries());
    expect(restored).toContain("Review state carefully.");
    expect(restored).not.toContain("Reflect briefly");
    inspectTarget(second.child, "tracked.txt", "export const marker = 2;\n");
    await submitSuccess(second.child, "SECOND REVIEW");
    const followUp = await second.pending;
    const followResults = resultsOf(followUp);
    expect(followResults[0]?.conversationId).toBe(conversationId);
    expect(followResults[0]?.checkpoint).toMatchObject({
      conversationId,
      parentCheckpointId: firstCheckpoint.checkpointId,
    });
    expect(text(followUp)).toContain("SECOND REVIEW");
    expect(text(followUp)).toContain(`Conversation: ${conversationId}`);
    expect(text(followUp)).not.toContain("FIRST REVIEW");
    expect(JSON.stringify(followUp.content)).not.toContain("marker = 2");
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
    const originalAfter = reviewRunEntries(current).at(-2);
    const originalAfterDetails =
      originalAfter?.type === "message"
        ? (originalAfter.message as { details?: unknown }).details
        : undefined;
    expect(JSON.stringify(originalAfterDetails)).toBe(originalDetails);
  });

  it("requires current evidence for a direct follow-up submit even after compaction", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const firstResult = resultsOf(fresh)[0];
    if (!firstResult) throw new Error("Missing fresh Review result.");
    const conversationId = firstResult.conversationId as string;
    const firstCheckpointId = (firstResult.checkpoint as { checkpointId: string }).checkpointId;
    const firstPrompt = first.child.session.prompt.mock.calls[0]?.[0] as string;

    const rejected = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const followUpPrompt = rejected.child.session.prompt.mock.calls[0]?.[0] as string;
    expect(followUpPrompt).toContain("## Review Criteria changes");
    expect(followUpPrompt).toContain("unchanged from the previous Review Task");
    rejected.child.session.messages = (
      rejected.child.session.sessionManager as SessionManager
    ).buildSessionContext().messages;
    expect(JSON.stringify(rejected.child.session.messages)).toContain("frozen");
    const rejectedSubmit = await submit(rejected.child, "Attempted without evidence.");
    expect(rejectedSubmit).toMatchObject({
      isError: true,
      details: { reason: "missing-target-evidence" },
    });
    rejected.child.finish("Attempted without current inspection.");
    const failed = await rejected.pending;
    expect(resultsOf(failed)[0]).toMatchObject({
      status: "failed",
      failureCode: "missing-structured-output",
    });
    expect((resultsOf(failed)[0] as Record<string, unknown>).checkpoint).toBeUndefined();

    const compactedRejection = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      2,
    );
    const rejectedManager = compactedRejection.child.session.sessionManager as SessionManager;
    const firstRestoredPrompt = rejectedManager
      .getEntries()
      .find((entry) => entry.type === "message" && entry.message.role === "user");
    if (!firstRestoredPrompt) throw new Error("Missing restored prompt entry.");
    rejectedManager.appendCompaction("Summary keeps old history.", firstRestoredPrompt.id, 100);
    const compactedMessages = rejectedManager.buildSessionContext().messages;
    compactedRejection.child.session.messages = compactedMessages;
    const compactedUserPrompts = compactedMessages
      .filter((message) => message.role === "user")
      .map((message) => message.content);
    expect(compactedUserPrompts).toContain(firstPrompt);
    expect(compactedUserPrompts).toContain(followUpPrompt);
    expect(JSON.stringify(compactedMessages)).toContain("frozen");
    const compactedSubmit = await submit(compactedRejection.child, "Compacted attempt.");
    expect(compactedSubmit).toMatchObject({
      isError: true,
      details: { reason: "missing-target-evidence" },
    });
    compactedRejection.child.finish("Compacted attempt failed.");
    expect(resultsOf(await compactedRejection.pending)[0]).toMatchObject({ status: "failed" });

    const retry = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      3,
    );
    const manager = retry.child.session.sessionManager as SessionManager;
    const currentPrompt = manager.getEntries().at(-1);
    if (currentPrompt?.type !== "message" || currentPrompt.message.role !== "user") {
      throw new Error("Missing follow-up prompt entry.");
    }
    manager.appendCompaction("Compacted earlier review context.", currentPrompt.id, 100);
    retry.child.session.messages = manager.buildSessionContext().messages;
    inspectTarget(retry.child, "tracked.txt", "frozen\n");
    await submitSuccess(retry.child, "SECOND REVIEW");
    const succeeded = await retry.pending;
    const compatedCheckpoint = resultsOf(succeeded)[0]?.checkpoint as {
      checkpointId: string;
    };
    expect(resultsOf(succeeded)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: firstCheckpointId },
    });

    const afterCompaction = await startReview(
      current,
      {
        target: {},
        tasks: [{ continue: { conversationId } }],
      },
      4,
    );
    const afterCompactionEntries = afterCompaction.child.session.sessionManager.getEntries();
    expect(JSON.stringify(afterCompactionEntries)).toContain("Compacted earlier review context.");
    const retryPrompt = retry.child.session.prompt.mock.calls[0]?.[0] as string;
    expect(
      afterCompactionEntries.filter(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "user" &&
          entry.message.content === retryPrompt,
      ),
    ).toHaveLength(2);
    inspectTarget(afterCompaction.child);
    await submitSuccess(afterCompaction.child, "THIRD REVIEW");
    const third = await afterCompaction.pending;
    expect(resultsOf(third)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: compatedCheckpoint.checkpointId },
    });
  });

  it("allows one evidence correction in a direct follow-up and completes after native read", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const firstResult = resultsOf(fresh)[0];
    if (!firstResult) throw new Error("Missing fresh Review result.");
    const conversationId = firstResult.conversationId as string;
    const firstCheckpointId = (firstResult.checkpoint as { checkpointId: string }).checkpointId;

    const followUp = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const correction = await submit(followUp.child, "Attempted without evidence.");
    expect(correction).toMatchObject({
      isError: true,
      details: { reason: "missing-target-evidence" },
    });
    expect(correction).not.toHaveProperty("terminate", true);
    expect(text(correction)).toMatch(/native read/i);
    expect(text(correction)).toMatch(/submit_review/i);

    inspectTarget(followUp.child, "tracked.txt", "frozen\n");
    await submitSuccess(followUp.child, "SECOND REVIEW");
    const completed = await followUp.pending;
    expect(resultsOf(completed)[0]).toMatchObject({
      status: "completed",
      verdict: "pass",
      conversationId,
      checkpoint: { parentCheckpointId: firstCheckpointId },
    });
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
  });

  it("fails closed with an evidence reason when shell metadata replaces native read", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;

    const followUp = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const correction = await submit(followUp.child, "Attempted without evidence.");
    expect(correction).not.toHaveProperty("terminate", true);
    appendTool(followUp.child, "bash", { command: "sed -n '1p' tracked.txt" }, "frozen\n");
    appendTool(followUp.child, "bash", { command: "git status --short" }, " M tracked.txt\n");
    appendTool(followUp.child, "bash", { command: "sha256sum tracked.txt" }, "abc tracked.txt\n");

    const repeated = await submit(followUp.child, "Attempted after shell metadata.");
    expect(repeated).toMatchObject({
      isError: true,
      terminate: true,
      details: { reason: "missing-target-evidence" },
    });
    followUp.child.finish("Attempted without current inspection.");
    const failed = await followUp.pending;
    const result = resultsOf(failed)[0];
    expect(result).toMatchObject({
      status: "failed",
      failureCode: "missing-structured-output",
    });
    expect(result?.failureReason).toMatch(/Target Evidence/i);
    expect(result?.failureReason).toMatch(/native read/i);
    const failedText = text(failed);
    expect(failedText).toContain("Status: failed (missing-structured-output)");
    expect(failedText).toMatch(/Reason: .*Target Evidence/i);
    expect(failedText).toContain(result?.failureReason as string);
    expect(result?.checkpoint).toBeUndefined();
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
  });

  it("restores the latest checkpoint after restarting the session without auditing", async () => {
    const current = await startHarness({ persistentParent: true });
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;

    current.manager.appendCompaction("Parent summary only.", null, 100);
    expect(JSON.stringify(current.manager.buildSessionContext())).not.toContain("FIRST REVIEW");
    await current.reopenParent();
    const second = await startReview(
      current,
      {
        target: {},
        tasks: [{ continue: { conversationId } }],
      },
      1,
    );
    const restored = JSON.stringify(second.child.session.sessionManager.getEntries());
    expect(restored).toContain("Review state carefully.");
    expect(restored).toContain("frozen");
    inspectTarget(second.child);
    await submitSuccess(second.child, "SECOND REVIEW");
    const followUp = await second.pending;
    expect(resultsOf(followUp)[0]).toMatchObject({ status: "completed", conversationId });
  });

  it("rejects missing criteria inputs explicitly and keeps the checkpoint usable after restore", async () => {
    const current = await startHarness();
    writeFileSync(join(current.ctx.cwd, "rules.md"), "# Rules\nRequire labeled output.\n");
    const task = {
      ...stateTask(),
      sources: [{ path: "rules.md" }],
    };
    const first = await startReview(current, { target: {}, tasks: [task] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const childrenBefore = current.children.length;

    rmSync(join(current.ctx.cwd, "rules.md"));
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/Missing review file/i);
    expect(current.children).toHaveLength(childrenBefore);
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);

    writeFileSync(join(current.ctx.cwd, "rules.md"), "# Rules\nRequire labeled output.\n");
    const retry = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    inspectTarget(retry.child);
    await submitSuccess(retry.child, "SECOND REVIEW");
    await expect(retry.pending).resolves.toMatchObject({
      details: { results: [{ status: "completed", conversationId }] },
    });
  });

  it("rejects task overrides explicitly", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const children = current.children.length;

    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId: "review-missing" } }],
      }),
    ).rejects.toThrow(/Unknown or off-branch review conversation/i);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId }, instructions: "Different task." }],
      }),
    ).rejects.toThrow(/Invalid review execution input/i);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ id: "state", conversationId }],
      }),
    ).rejects.toThrow(/Invalid review execution input|Review task mode is required/i);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        paths: ["tracked.txt"],
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/preserve.*Review Scope/i);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        sharedContext: "Different shared context.",
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/preserve.*shared context/i);
    expect(current.children).toHaveLength(children);
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
  });

  it("keeps the follow-up checkpoint before a retrospective and excludes retrospective messages and usage", async () => {
    const current = await startHarness();
    configureDebugRegistry({ enabled: true, agentRunRetrospectivesEnabled: true });
    detach = subscribeDebugPersistence(vi.fn());
    const retrospectiveUsage = {
      input: 60,
      output: 39,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 99,
      cost: { input: 0.06, output: 0.039, cacheRead: 0, cacheWrite: 0, total: 0.099 },
    };
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    expect(fresh.usage?.totalTokens).toBe(30);
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(fresh)[0]?.checkpoint as { checkpointId: string };
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
    await vi.waitFor(() => expect(first.child.session.prompt).toHaveBeenCalledTimes(2));
    expect(first.child.session.prompt.mock.calls[1]?.[0]).toContain("Reflect briefly");
    expect(first.child.runtime.dispose).not.toHaveBeenCalled();

    const second = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const secondEntriesBefore = JSON.stringify(second.child.session.sessionManager.getEntries());
    expect(secondEntriesBefore).toContain("FIRST REVIEW");
    expect(secondEntriesBefore).not.toContain("Reflect briefly");
    expect(secondEntriesBefore).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");

    first.child.finish("DISTINCTIVE RETROSPECTIVE ANSWER", retrospectiveUsage);
    await vi.waitFor(() => expect(first.child.runtime.dispose).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(
        getDebugEvents({ category: "agent-run-retrospective", source: "supi-review" }).events[0]
          ?.data,
      ).toMatchObject({
        status: "completed",
        text: "DISTINCTIVE RETROSPECTIVE ANSWER",
        usage: { total: 99 },
      }),
    );
    expect(JSON.stringify(second.child.session.sessionManager.getEntries())).not.toContain(
      "DISTINCTIVE RETROSPECTIVE ANSWER",
    );
    inspectTarget(second.child);
    await submitSuccess(second.child, "SECOND REVIEW");
    const followUp = await second.pending;
    expect(followUp.usage?.totalTokens).toBe(30);
    const secondCheckpoint = resultsOf(followUp)[0]?.checkpoint as { checkpointId: string };
    expect(secondCheckpoint).toMatchObject({ parentCheckpointId: firstCheckpoint.checkpointId });
    expect(JSON.stringify(secondCheckpoint)).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");
    expect(JSON.stringify(secondCheckpoint)).not.toContain("Reflect briefly");

    const third = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      2,
    );
    const thirdEntries = JSON.stringify(third.child.session.sessionManager.getEntries());
    expect(thirdEntries).toContain("SECOND REVIEW");
    expect(thirdEntries).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");
    expect(thirdEntries).not.toContain("Reflect briefly");
    inspectTarget(third.child);
    await submitSuccess(third.child, "THIRD REVIEW");
    const thirdResult = await third.pending;
    expect(resultsOf(thirdResult)[0]).toMatchObject({
      status: "completed",
      checkpoint: { parentCheckpointId: secondCheckpoint.checkpointId },
    });
  });

  it("rejects concurrent advances and releases the claim after failure and cancellation", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(fresh)[0]?.checkpoint as { checkpointId: string };

    const failedAttempt = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/active Review Follow-up/i);
    expect(current.children).toHaveLength(2);
    failedAttempt.child.finish("FAILED ATTEMPT DISTINCTIVE");
    const failedResult = await failedAttempt.pending;
    expect(resultsOf(failedResult)[0]).toMatchObject({ status: "failed" });
    expect((resultsOf(failedResult)[0] as Record<string, unknown>).checkpoint).toBeUndefined();

    const retry = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      2,
    );
    const retryEntries = JSON.stringify(retry.child.session.sessionManager.getEntries());
    expect(retryEntries).toContain("FIRST REVIEW");
    expect(retryEntries).not.toContain("FAILED ATTEMPT DISTINCTIVE");
    inspectTarget(retry.child);
    await submitSuccess(retry.child, "SECOND REVIEW");
    const retried = await retry.pending;
    const secondCheckpoint = resultsOf(retried)[0]?.checkpoint as { checkpointId: string };
    expect(secondCheckpoint).toMatchObject({ parentCheckpointId: firstCheckpoint.checkpointId });

    const cancelAttempt = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      3,
    );
    const registry = getAgentRunRegistry(current.pi);
    const activeRun = registry
      .snapshot()
      .runs.filter((run) => run.active && run.kind === "Reviewer")
      .at(-1);
    if (!activeRun) throw new Error("Missing active Reviewer run.");
    await expect(registry.stop(activeRun.runKey)).resolves.toBe("accepted");
    const canceled = await cancelAttempt.pending;
    expect(resultsOf(canceled)[0]).toMatchObject({ status: "canceled" });
    expect((resultsOf(canceled)[0] as Record<string, unknown>).checkpoint).toBeUndefined();

    const afterCancel = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      4,
    );
    const afterCancelEntries = JSON.stringify(
      afterCancel.child.session.sessionManager.getEntries(),
    );
    expect(afterCancelEntries).toContain("SECOND REVIEW");
    expect(afterCancelEntries).not.toContain("FAILED ATTEMPT DISTINCTIVE");
    inspectTarget(afterCancel.child);
    await submitSuccess(afterCancel.child, "THIRD REVIEW");
    const recovered = await afterCancel.pending;
    expect(resultsOf(recovered)[0]).toMatchObject({
      status: "completed",
      checkpoint: { parentCheckpointId: secondCheckpoint.checkpointId },
    });
  });

  it("blocks competing advances in the delivery gap and releases an unstored result", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(fresh)[0]?.checkpoint as { checkpointId: string };

    const unstored = current.invoke(
      "review_run",
      { mode: "foreground", target: {}, tasks: [{ continue: { conversationId } }] },
      false,
    );
    await vi.waitFor(() => expect(current.children).toHaveLength(2));
    const child = childAt(current, 1);
    await vi.waitFor(() => expect(child.session.isStreaming).toBe(true));
    inspectTarget(child);
    await submitSuccess(child, "SECOND REVIEW");
    expect(resultsOf(await unstored)[0]).toMatchObject({ status: "completed", conversationId });

    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/not stored yet/i);
    expect(current.children).toHaveLength(2);

    await current.endTurn();
    const retry = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      2,
    );
    const retryEntries = JSON.stringify(retry.child.session.sessionManager.getEntries());
    expect(retryEntries).toContain("FIRST REVIEW");
    expect(retryEntries).not.toContain("SECOND REVIEW");
    inspectTarget(retry.child);
    await submitSuccess(retry.child, "THIRD REVIEW");
    const resumed = await retry.pending;
    expect(resultsOf(resumed)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: firstCheckpoint.checkpointId },
    });
  });

  it("uses only the active branch and rejects damaged or stale checkpoints without fallback", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const firstResultEntry = reviewRunEntries(current).at(-1);
    const branchParentId = firstResultEntry?.type === "message" ? firstResultEntry.parentId : null;
    if (!firstResultEntry || branchParentId === null)
      throw new Error("Missing stored result parent.");
    const branchResultId = firstResultEntry.id;

    current.manager.branch(branchParentId);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/Unknown or off-branch review conversation/i);
    expect(current.children).toHaveLength(1);

    current.manager.branch(branchResultId);
    const second = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    inspectTarget(second.child);
    await submitSuccess(second.child, "SECOND REVIEW");
    const followUp = await second.pending;
    const secondCheckpoint = resultsOf(followUp)[0]?.checkpoint as { checkpointId: string };
    const secondResultEntry = reviewRunEntries(current).at(-1);
    if (secondResultEntry?.type !== "message" || secondResultEntry.message.role !== "toolResult") {
      throw new Error("Missing second result entry.");
    }
    const secondTask = (
      secondResultEntry.message.details as {
        results: Array<{ checkpoint: { version: number } }>;
      }
    ).results[0];
    if (!secondTask) throw new Error("Missing second checkpoint.");
    secondTask.checkpoint.version = 77;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/unsupported checkpoint version/i);
    expect(current.children).toHaveLength(2);
    expect(secondCheckpoint.checkpointId).toEqual(expect.any(String));
  });

  it("rejects a stale parent checkpoint instead of falling back to an older successor", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(fresh)[0]?.checkpoint as { checkpointId: string };
    const second = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    inspectTarget(second.child);
    await submitSuccess(second.child, "SECOND REVIEW");
    await second.pending;
    const third = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      2,
    );
    inspectTarget(third.child);
    await submitSuccess(third.child, "THIRD REVIEW");
    const thirdResult = await third.pending;
    const thirdCheckpoint = resultsOf(thirdResult)[0]?.checkpoint as {
      parentCheckpointId: string | null;
    };
    const thirdParent = thirdCheckpoint.parentCheckpointId;
    const latestEntry = reviewRunEntries(current).at(-1);
    if (latestEntry?.type !== "message" || latestEntry.message.role !== "toolResult") {
      throw new Error("Missing latest result entry.");
    }
    const latestTask = (
      latestEntry.message.details as {
        results: Array<{ checkpoint: { parentCheckpointId: string | null } }>;
      }
    ).results[0];
    if (!latestTask) throw new Error("Missing latest checkpoint.");
    latestTask.checkpoint.parentCheckpointId = firstCheckpoint.checkpointId;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/missing, stale, or off-branch/i);
    expect(current.children).toHaveLength(3);
    expect(thirdParent).not.toBe(firstCheckpoint.checkpointId);
  });

  it("keeps Review and Delegation conversation references distinct", async () => {
    const current = await startHarness({
      extensions: [agentExtension],
      config: { agent: { maxConcurrentRuns: 4 } },
    });
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const reviewConversationId = resultsOf(fresh)[0]?.conversationId as string;

    await expect(
      current.invoke("agent_run", {
        mode: "foreground",
        tasks: [
          {
            id: "wrong-reference",
            continue: { conversationId: reviewConversationId },
            instructions: "Inspect with the wrong reference.",
          },
        ],
      }),
    ).rejects.toThrow(/Unknown or off-branch conversation/i);

    const agentRun = current.invoke("agent_run", {
      mode: "foreground",
      tasks: [
        {
          id: "agent",
          new: { profile: "explore" },
          instructions: "Inspect the repository.",
        },
      ],
    });
    await vi.waitFor(() => expect(current.children).toHaveLength(2));
    const agentChild = childAt(current, 1);
    await vi.waitFor(() => expect(agentChild.session.isStreaming).toBe(true));
    agentChild.finish("Agent result.");
    const delegated = await agentRun;
    const agentConversationId = (delegated.details as { tasks: Array<{ conversationId: string }> })
      .tasks[0]?.conversationId;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId: agentConversationId } }],
      }),
    ).rejects.toThrow(/Unknown review conversation reference/i);
    expect(current.children).toHaveLength(2);
  });

  it("exposes Review Follow-ups in the default schema while rejecting stray selector fields", async () => {
    harness = await reviewHarness(sdk, {});
    const tool = harness.pi.tools.find(
      (candidate) => (candidate as { name?: string }).name === "review_run",
    ) as { parameters: unknown };
    const schema = JSON.stringify(tool.parameters);
    expect(schema).toContain('"continue"');
    expect(schema).toContain('"conversationId"');
    await expect(
      harness.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [
          { id: "state", mode: "state", instructions: "Review.", conversationId: "review-x" },
        ],
      }),
    ).rejects.toThrow(/Invalid review execution input|Review task mode is required/i);
  });
});
