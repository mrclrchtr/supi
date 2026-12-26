import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  configureDebugRegistry,
  getDebugEvents,
  subscribeDebugPersistence,
} from "@mrclrchtr/supi-core/debug";
import { getTool } from "@mrclrchtr/supi-test-utils";
import type { BackgroundHarness, ControlledChild } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fullReport,
  type ReviewHarnessExtras,
  reviewHarness,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { containingLine } from "../helpers/review-fixtures.ts";
import { createReviewFollowUpHelpers, stateTask } from "../helpers/review-follow-up.ts";
import { expectStructuredContent } from "../helpers/structured-result.ts";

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

const { inspectTarget, resultsOf, startReview, submitSuccess } = createReviewFollowUpHelpers(sdk);

async function startHarness(options: ReviewHarnessExtras = {}): Promise<BackgroundHarness> {
  harness = await reviewHarness(sdk, {}, options);
  return harness;
}

async function startBackgroundReview(
  current: BackgroundHarness,
  params: Record<string, unknown>,
): Promise<{
  batchId: string;
  started: { content: unknown; details?: unknown };
  children: ControlledChild[];
}> {
  const startIndex = current.children.length;
  const taskCount = (params.tasks as unknown[]).length;
  const started = await current.invoke("review_run", { mode: "background", ...params });
  await waitForReviewers(current, taskCount);
  expect(current.children).toHaveLength(startIndex + taskCount);
  return {
    batchId: (started.details as { batchId: string }).batchId,
    started: started as { content: unknown; details?: unknown },
    children: current.children.slice(startIndex),
  };
}

function childForTask(children: readonly ControlledChild[], id: string): ControlledChild {
  const prompt = `Review ${id} carefully.`;
  const child = children.find((candidate) =>
    (candidate.session.prompt.mock.calls[0]?.[0] as string | undefined)?.includes(prompt),
  );
  if (!child) throw new Error(`Missing Reviewer child for task ${JSON.stringify(id)}.`);
  return child;
}

function stripCheckpoints(result: { details: Record<string, unknown> }) {
  const details = result.details as { results: Array<Record<string, unknown>> };
  for (const task of details.results) delete task.checkpoint;
  return { details };
}

function startForegroundFollowUp(current: BackgroundHarness, conversationId: string) {
  return startReview(
    current,
    { target: {}, tasks: [{ continue: { conversationId } }] },
    current.children.length,
  );
}

async function collectSavedBackground(
  current: BackgroundHarness,
  summary = "SAVED INITIAL",
): Promise<{
  conversationId: string;
  checkpoint: { checkpointId: string; entries: unknown[]; leafId: string | null };
  leaf: string;
}> {
  const cwd = current.ctx.cwd;
  const initial = await startBackgroundReview(current, {
    target: {},
    tasks: [stateTask("state")],
  });
  const child = initial.children[0];
  if (!child) throw new Error("Missing initial Reviewer child.");
  inspectTarget(child, "tracked.txt", `${summary} EVIDENCE\n`);
  await submitSuccess(child, summary);
  await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
  const collected = await current.invoke("agent_result", {
    batchId: initial.batchId,
    wait: true,
  });
  const saved = resultsOf(collected)[0];
  const conversationId = saved?.conversationId as string | undefined;
  const checkpoint = saved?.checkpoint as
    | { checkpointId: string; entries: unknown[]; leafId: string | null }
    | undefined;
  const leaf = current.manager.getLeafId();
  if (!conversationId || !checkpoint || !leaf) {
    throw new Error("Missing saved background Review checkpoint.");
  }
  return { conversationId, checkpoint, leaf };
}

function childWithMarker(
  children: readonly ControlledChild[],
  marker: string,
): { matched: ControlledChild; sibling: ControlledChild } {
  const matched = children.find((child) =>
    JSON.stringify(child.session.sessionManager.getEntries()).includes(marker),
  );
  const sibling = children.find((child) => child !== matched);
  if (!matched || !sibling) throw new Error(`Missing Reviewer children for ${marker}.`);
  return { matched, sibling };
}

describe("background Review Follow-up collection", () => {
  it("collects per-task checkpoints and continues one reviewer without reattaching repeats", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const { batchId, children } = await startBackgroundReview(current, {
      target: {},
      tasks: [stateTask("alpha"), stateTask("beta")],
    });
    const alphaChild = childForTask(children, "alpha");
    const betaChild = childForTask(children, "beta");
    inspectTarget(alphaChild, "tracked.txt", "ALPHA EVIDENCE\n");
    await submitSuccess(alphaChild, "ALPHA FIRST", [
      {
        title: "Alpha issue",
        description: "Alpha needs work.",
        blocksAcceptance: true,
        impact: "medium",
        effort: "small",
        confidence: 0.8,
      },
    ]);
    inspectTarget(betaChild, "tracked.txt", "BETA EVIDENCE\n");
    await submitSuccess(betaChild, "BETA FIRST");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    const collected = await current.invoke("agent_result", { batchId, wait: true });
    const results = resultsOf(collected);
    expect(results.map((result) => result.taskId)).toEqual(["alpha", "beta"]);
    const alphaConversation = results[0]?.conversationId as string;
    const betaConversation = results[1]?.conversationId as string;
    expect(alphaConversation).toMatch(/^review-/);
    expect(betaConversation).toMatch(/^review-/);
    expect(betaConversation).not.toBe(alphaConversation);
    const alphaCheckpoint = results[0]?.checkpoint as {
      checkpointId: string;
      parentCheckpointId: string | null;
    };
    const betaCheckpoint = results[1]?.checkpoint as {
      checkpointId: string;
      parentCheckpointId: string | null;
    };
    expect(alphaCheckpoint).toMatchObject({ parentCheckpointId: null });
    expect(betaCheckpoint).toMatchObject({ parentCheckpointId: null });
    expect(results[0]).toMatchObject({ findingReferences: ["F1"] });
    expect(results[1]).toMatchObject({ findingReferences: [] });
    const report = text(collected);
    expect(collected.details.followUpId).toBeUndefined();
    expect(report).toContain("alpha: state tasks require a full assessment");
    expect(containingLine(report, "[F1]", "Alpha issue")).toContain("blocking");
    expect(report).toContain(`Conversation: ${alphaConversation}`);
    expect(report).toContain(`Conversation: ${betaConversation}`);
    expect(report).toContain("continue:");
    expect(report).not.toContain("verify:");
    expect(report).not.toContain("tracked.txt should not say frozen");
    expect(JSON.stringify(collected.content)).not.toContain("ALPHA EVIDENCE");
    expect(JSON.stringify(collected.content)).not.toContain("BETA EVIDENCE");

    // Repeated and concurrent reads keep the same report without reattaching checkpoints.
    const [repeatA, repeatB] = await Promise.all([
      current.invoke("agent_result", { batchId }, { endTurn: false }),
      current.invoke("agent_result", { batchId }, { endTurn: false }),
    ]);
    await current.endTurn();
    const tool = getTool(current.pi, "agent_result");
    const original = expectStructuredContent(tool, collected);
    expect(JSON.stringify(original)).not.toMatch(
      /ALPHA EVIDENCE|BETA EVIDENCE|packetHash|checkpointId/,
    );
    for (const repeat of [repeatA, repeatB]) {
      expect(expectStructuredContent(tool, repeat).results).toEqual(original.results);
      expect(text(repeat)).toMatch(/alpha.*repeat/i);
    }
    expect(resultsOf(repeatA)[0]?.conversationId).toBe(alphaConversation);
    expect(resultsOf(repeatA)[0]?.findingReferences).toEqual(["F1"]);
    expect(resultsOf(repeatA)[0]?.checkpoint).toBeUndefined();

    writeFileSync(join(cwd, "tracked.txt"), "revised\n");
    git(cwd, "add", "tracked.txt");
    git(cwd, "commit", "-m", "revised");
    const { pending: followUp, child: followUpChild } = await startForegroundFollowUp(
      current,
      alphaConversation,
    );
    const restored = JSON.stringify(followUpChild.session.sessionManager.getEntries());
    expect(restored).toContain("ALPHA FIRST");
    expect(restored).not.toContain("BETA FIRST");
    expect(reviewWorktrees(cwd)).toHaveLength(1);
    inspectTarget(followUpChild, "tracked.txt", "revised\n");
    await submitSuccess(
      followUpChild,
      "ALPHA SECOND",
      [],
      [{ reference: "F1", disposition: "resolved", explanation: "Verified the alpha fix." }],
    );
    const continued = await followUp;
    expect(reviewWorktrees(cwd)).toHaveLength(0);
    expect(resultsOf(continued)[0]).toMatchObject({
      status: "completed",
      conversationId: alphaConversation,
      findingReferences: [],
      checkpoint: { parentCheckpointId: alphaCheckpoint.checkpointId },
    });

    const followData = expectStructuredContent(getTool(current.pi, "review_run"), continued);
    expect(followData).toMatchObject({
      workspaceReceipt: {
        toCommit: git(cwd, "rev-parse", "HEAD"),
        includeUncommittedChanges: true,
      },
      results: [{ assessment: "full", verdict: "pass" }],
    });
    expect(text(continued)).toContain("Reviewed state:");
    // A late repeat of the original collection does not rewind the newer checkpoint.
    const late = await current.invoke("agent_result", { batchId });
    expect(late.usage).toBeUndefined();
    expect(expectStructuredContent(tool, late)).toEqual({
      ...original,
      delivery: [
        { taskId: "alpha", status: "repeat" },
        { taskId: "beta", status: "repeat" },
      ],
    });
    expect(text(late)).toContain("Reviewed state:");
    expect(resultsOf(late)[0]?.conversationId).toBe(alphaConversation);
    expect(resultsOf(late)[0]?.checkpoint).toBeUndefined();
    const { pending: secondFollowUp, child: secondChild } = await startForegroundFollowUp(
      current,
      alphaConversation,
    );
    inspectTarget(secondChild, "tracked.txt", "revised\n");
    await submitSuccess(secondChild, "ALPHA THIRD");
    const third = await secondFollowUp;
    expect(resultsOf(third)[0]).toMatchObject({
      status: "completed",
      conversationId: alphaConversation,
      checkpoint: { parentCheckpointId: expect.any(String) },
    });
    const thirdParent = (
      resultsOf(third)[0]?.checkpoint as { parentCheckpointId?: string } | undefined
    )?.parentCheckpointId;
    expect(thirdParent).not.toBe(alphaCheckpoint.checkpointId);
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("locks a background successor until a saved collection and permits failed and canceled retries", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const initial = await startBackgroundReview(current, {
      target: {},
      tasks: [stateTask("state")],
    });
    const initialChild = initial.children[0];
    if (!initialChild) throw new Error("Missing initial Reviewer child.");
    inspectTarget(initialChild, "tracked.txt", "INITIAL EVIDENCE\n");
    await submitSuccess(initialChild, "INITIAL REVIEW");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    const collected = await current.invoke("agent_result", {
      batchId: initial.batchId,
      wait: true,
    });
    const conversationId = resultsOf(collected)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(collected)[0]?.checkpoint as { checkpointId: string };

    const successor = await startBackgroundReview(current, {
      target: {},
      tasks: [{ continue: { conversationId } }],
    });
    const successorChild = successor.children[0];
    if (!successorChild) throw new Error("Missing background follow-up child.");
    expect(JSON.stringify(successorChild.session.sessionManager.getEntries())).toContain(
      "INITIAL REVIEW",
    );
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/active Review Follow-up/i);
    inspectTarget(successorChild, "tracked.txt", "INITIAL EVIDENCE\n");
    await submitSuccess(successorChild, "SUCCESSOR REVIEW");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    // The completed successor blocks a competing advance until collection.
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/completed background work|agent_result/i);
    const successorCollected = await current.invoke("agent_result", {
      batchId: successor.batchId,
      wait: true,
    });
    const secondCheckpoint = resultsOf(successorCollected)[0]?.checkpoint as {
      checkpointId: string;
    };
    expect(resultsOf(successorCollected)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: firstCheckpoint.checkpointId },
    });
    const repeated = await current.invoke("agent_result", { batchId: successor.batchId });
    expect(repeated.structuredContent).toMatchObject({
      results: (successorCollected.structuredContent as { results: unknown }).results,
    });
    expect(resultsOf(repeated)[0]?.checkpoint).toBeUndefined();

    // A failed background successor releases the lock and keeps the previous checkpoint.
    const failed = await startBackgroundReview(current, {
      target: {},
      tasks: [{ continue: { conversationId } }],
    });
    const failedChild = failed.children[0];
    if (!failedChild) throw new Error("Missing failed follow-up child.");
    failedChild.finish("FAILED ATTEMPT DISTINCTIVE");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    const failedCollected = await current.invoke("agent_result", {
      batchId: failed.batchId,
      wait: true,
    });
    const failedReport = text(failedCollected);
    expect(failedReport).toContain("Status: failed (missing-structured-output)");
    expect(failedReport).toMatch(/Reason: .*Target Evidence/i);
    expect(resultsOf(failedCollected)[0]?.failureReason).toMatch(/Target Evidence/i);
    const retry = await startForegroundFollowUp(current, conversationId);
    const retryEntries = JSON.stringify(retry.child.session.sessionManager.getEntries());
    expect(retryEntries).toContain("SUCCESSOR REVIEW");
    expect(retryEntries).not.toContain("FAILED ATTEMPT DISTINCTIVE");
    inspectTarget(retry.child, "tracked.txt", "INITIAL EVIDENCE\n");
    await submitSuccess(retry.child, "RETRY REVIEW");
    const retried = (await retry.pending) as { details?: unknown };
    const retryCheckpoint = resultsOf(retried)[0]?.checkpoint as { checkpointId: string };
    expect(resultsOf(retried)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: secondCheckpoint.checkpointId },
    });

    // Cancellation also releases the lock without replacing the previous checkpoint.
    const canceled = await startBackgroundReview(current, {
      target: {},
      tasks: [{ continue: { conversationId } }],
    });
    await current.invoke("agent_cancel", { batchId: canceled.batchId });
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    const afterCancel = await startForegroundFollowUp(current, conversationId);
    expect(JSON.stringify(afterCancel.child.session.sessionManager.getEntries())).toContain(
      "RETRY REVIEW",
    );
    inspectTarget(afterCancel.child, "tracked.txt", "INITIAL EVIDENCE\n");
    await submitSuccess(afterCancel.child, "AFTER CANCEL REVIEW");
    const resumed = (await afterCancel.pending) as { details?: unknown };
    expect(resultsOf(resumed)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: retryCheckpoint.checkpointId },
    });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("collects before a delayed retrospective finishes and keeps its messages out of follow-ups", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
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
    const initial = await startBackgroundReview(current, {
      target: {},
      tasks: [stateTask("state")],
    });
    const initialChild = initial.children[0];
    if (!initialChild) throw new Error("Missing initial Reviewer child.");
    inspectTarget(initialChild, "tracked.txt", "RETRO EVIDENCE\n");
    await submitSuccess(initialChild, "RETRO INITIAL");
    await vi.waitFor(() => expect(initialChild.session.prompt).toHaveBeenCalledTimes(2));
    expect(initialChild.runtime.dispose).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    const collected = await current.invoke("agent_result", {
      batchId: initial.batchId,
      wait: true,
    });
    expect(fullReport(collected)).toContain("RETRO INITIAL");
    const conversationId = resultsOf(collected)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(collected)[0]?.checkpoint as { checkpointId: string };

    const second = await startForegroundFollowUp(current, conversationId);
    const secondEntries = JSON.stringify(second.child.session.sessionManager.getEntries());
    expect(secondEntries).toContain("RETRO INITIAL");
    expect(secondEntries).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");
    inspectTarget(second.child, "tracked.txt", "RETRO EVIDENCE\n");
    await submitSuccess(second.child, "RETRO SECOND");
    const secondResult = (await second.pending) as { details?: unknown };
    const secondCheckpoint = resultsOf(secondResult)[0]?.checkpoint as {
      checkpointId: string;
    };
    expect(resultsOf(secondResult)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: firstCheckpoint.checkpointId },
    });
    expect(secondResult.details && JSON.stringify(secondResult.details)).not.toContain(
      "DISTINCTIVE RETROSPECTIVE ANSWER",
    );
    expect(JSON.stringify(secondCheckpoint)).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    initialChild.finish("DISTINCTIVE RETROSPECTIVE ANSWER", retrospectiveUsage);
    await vi.waitFor(() => expect(initialChild.runtime.dispose).toHaveBeenCalled());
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

    // A late repeat stays stable and does not leak retrospective content.
    const late = await current.invoke("agent_result", { batchId: initial.batchId });
    expect(late.structuredContent).toMatchObject({
      results: (collected.structuredContent as { results: unknown }).results,
    });
    expect(JSON.stringify(late)).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");
    expect(resultsOf(late)[0]?.checkpoint).toBeUndefined();

    const third = await startForegroundFollowUp(current, conversationId);
    const thirdEntries = JSON.stringify(third.child.session.sessionManager.getEntries());
    expect(thirdEntries).toContain("RETRO SECOND");
    expect(thirdEntries).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");
    inspectTarget(third.child, "tracked.txt", "RETRO EVIDENCE\n");
    await submitSuccess(third.child, "RETRO THIRD");
    const thirdResult = (await third.pending) as {
      details?: unknown;
      usage?: { totalTokens?: number };
    };
    expect(resultsOf(thirdResult)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: secondCheckpoint.checkpointId },
    });
    expect(thirdResult.usage?.totalTokens).not.toBe(99);
    expect(JSON.stringify(thirdResult.details)).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");
  });

  it("continues a collected background reviewer after reopening the persisted session", async () => {
    const current = await startHarness({ persistentParent: true });
    const cwd = current.ctx.cwd;
    const initial = await startBackgroundReview(current, {
      target: {},
      tasks: [stateTask("state")],
    });
    const child = initial.children[0];
    if (!child) throw new Error("Missing initial Reviewer child.");
    inspectTarget(child, "tracked.txt", "PERSISTED EVIDENCE\n");
    await submitSuccess(child, "PERSISTED HISTORY");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    const collected = await current.invoke("agent_result", {
      batchId: initial.batchId,
      wait: true,
    });
    const conversationId = resultsOf(collected)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(collected)[0]?.checkpoint as { checkpointId: string };

    await current.reopenParent();
    const followUp = await startForegroundFollowUp(current, conversationId);
    expect(JSON.stringify(followUp.child.session.sessionManager.getEntries())).toContain(
      "PERSISTED HISTORY",
    );
    inspectTarget(followUp.child, "tracked.txt", "PERSISTED EVIDENCE\n");
    await submitSuccess(followUp.child, "PERSISTED SECOND");
    const result = (await followUp.pending) as { details?: unknown };
    expect(resultsOf(result)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: firstCheckpoint.checkpointId },
    });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("rejects off-branch collection references and retries a stripped checkpoint collection", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const initial = await startBackgroundReview(current, {
      target: {},
      tasks: [stateTask("state")],
    });
    const initialChild = initial.children[0];
    if (!initialChild) throw new Error("Missing initial Reviewer child.");
    inspectTarget(initialChild, "tracked.txt", "BRANCH EVIDENCE\n");
    await submitSuccess(initialChild, "BRANCH INITIAL");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    const collected = await current.invoke("agent_result", {
      batchId: initial.batchId,
      wait: true,
    });
    const conversationId = resultsOf(collected)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(collected)[0]?.checkpoint as { checkpointId: string };
    const collectionEntry = current.manager
      .getBranch()
      .filter(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolName === "agent_result",
      )
      .at(-1);
    if (collectionEntry?.type !== "message") {
      throw new Error("Missing stored background collection.");
    }

    // Rewinding before the launch leaves no conversation on this branch.
    current.manager.resetLeaf();
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/Unknown or off-branch review conversation/i);
    current.manager.branch(collectionEntry.id);

    // A stripped background checkpoint keeps the successor locked until a retry saves it.
    const successor = await startBackgroundReview(current, {
      target: {},
      tasks: [{ continue: { conversationId } }],
    });
    const successorChild = successor.children[0];
    if (!successorChild) throw new Error("Missing successor child.");
    inspectTarget(successorChild, "tracked.txt", "BRANCH EVIDENCE\n");
    await submitSuccess(successorChild, "BRANCH SECOND");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    const stripped = await current.invoke(
      "agent_result",
      { batchId: successor.batchId, wait: true },
      { resultHook: stripCheckpoints },
    );
    expect(resultsOf(stripped)[0]).toMatchObject({ status: "completed", conversationId });
    const storedStripped = current.manager
      .getBranch()
      .filter(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolName === "agent_result",
      )
      .at(-1);
    const storedTasks =
      storedStripped?.type === "message" && storedStripped.message.role === "toolResult"
        ? (storedStripped.message.details as { results?: Array<{ checkpoint?: unknown }> }).results
        : undefined;
    expect(storedTasks?.[0]?.checkpoint).toBeUndefined();

    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/not stored yet|completed background work|agent_result/i);
    const retried = await current.invoke("agent_result", { batchId: successor.batchId });
    const secondCheckpoint = resultsOf(retried)[0]?.checkpoint as { checkpointId: string };
    expect(secondCheckpoint).toMatchObject({ parentCheckpointId: firstCheckpoint.checkpointId });

    const next = await startForegroundFollowUp(current, conversationId);
    expect(JSON.stringify(next.child.session.sessionManager.getEntries())).toContain(
      "BRANCH SECOND",
    );
    inspectTarget(next.child, "tracked.txt", "BRANCH EVIDENCE\n");
    await submitSuccess(next.child, "BRANCH THIRD");
    const third = (await next.pending) as { details?: unknown };
    expect(resultsOf(third)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: secondCheckpoint.checkpointId },
    });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("blocks a fresh background conversation until its stripped collected checkpoint is saved", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const initial = await startBackgroundReview(current, {
      target: {},
      tasks: [stateTask("state")],
    });
    const child = initial.children[0];
    if (!child) throw new Error("Missing Reviewer child.");
    inspectTarget(child, "tracked.txt", "FRESH STRIPPED EVIDENCE\n");
    await submitSuccess(child, "FRESH STRIPPED REVIEW");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    const stripped = await current.invoke(
      "agent_result",
      { batchId: initial.batchId, wait: true },
      { resultHook: stripCheckpoints },
    );
    const conversationId = resultsOf(stripped)[0]?.conversationId as string;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/not stored yet|Collect it with agent_result/i);

    const retried = await current.invoke("agent_result", { batchId: initial.batchId });
    expect(resultsOf(retried)[0]?.checkpoint).toBeDefined();
    const repeated = await current.invoke("agent_result", { batchId: initial.batchId });
    expect(resultsOf(repeated)[0]?.checkpoint).toBeUndefined();
    const followUp = await startForegroundFollowUp(current, conversationId);
    expect(JSON.stringify(followUp.child.session.sessionManager.getEntries())).toContain(
      "FRESH STRIPPED REVIEW",
    );
    inspectTarget(followUp.child, "tracked.txt", "FRESH STRIPPED EVIDENCE\n");
    await submitSuccess(followUp.child, "FRESH STRIPPED SECOND");
    const result = (await followUp.pending) as { details?: unknown };
    expect(resultsOf(result)[0]).toMatchObject({ status: "completed", conversationId });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("continues one background reviewer beside a fresh sibling without sharing history", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const initial = await startBackgroundReview(current, {
      target: {},
      tasks: [stateTask("alpha")],
    });
    const initialChild = initial.children[0];
    if (!initialChild) throw new Error("Missing initial Reviewer child.");
    inspectTarget(initialChild, "tracked.txt", "MIXED EVIDENCE\n");
    await submitSuccess(initialChild, "ALPHA HISTORY");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    const collected = await current.invoke("agent_result", {
      batchId: initial.batchId,
      wait: true,
    });
    const conversationId = resultsOf(collected)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(collected)[0]?.checkpoint as { checkpointId: string };

    const mixed = await startBackgroundReview(current, {
      target: {},
      tasks: [{ continue: { conversationId } }, stateTask("fresh")],
    });
    expect(mixed.children).toHaveLength(2);
    const alphaChild =
      mixed.children.find((candidate) =>
        JSON.stringify(candidate.session.sessionManager.getEntries()).includes("ALPHA HISTORY"),
      ) ?? undefined;
    const freshChild = mixed.children.find((candidate) => candidate !== alphaChild);
    if (!alphaChild || !freshChild) throw new Error("Missing mixed Reviewer children.");
    const alphaEntries = JSON.stringify(alphaChild.session.sessionManager.getEntries());
    const freshEntries = JSON.stringify(freshChild.session.sessionManager.getEntries());
    expect(alphaEntries).toContain("ALPHA HISTORY");
    expect(freshEntries).not.toContain("ALPHA HISTORY");
    expect(freshEntries).not.toContain("Review alpha carefully.");
    inspectTarget(alphaChild, "tracked.txt", "MIXED EVIDENCE\n");
    await submitSuccess(alphaChild, "ALPHA SECOND");
    inspectTarget(freshChild, "tracked.txt", "MIXED EVIDENCE\n");
    await submitSuccess(freshChild, "FRESH RESULT");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    const mixedCollected = await current.invoke("agent_result", {
      batchId: mixed.batchId,
      wait: true,
    });
    const results = resultsOf(mixedCollected);
    expect(results.map((result) => result.taskId)).toEqual(["alpha", "fresh"]);
    expect(results[0]).toMatchObject({
      status: "completed",
      conversationId,
      verdict: "pass",
      checkpoint: { parentCheckpointId: firstCheckpoint.checkpointId },
    });
    const freshResult = results[1];
    if (!freshResult) throw new Error("Missing fresh sibling result.");
    expect(freshResult).toMatchObject({
      status: "completed",
      verdict: "pass",
      checkpoint: { parentCheckpointId: null },
    });
    expect(freshResult.conversationId).not.toBe(conversationId);
    expect(text(mixedCollected)).toContain(`Conversation: ${conversationId}`);
    expect(text(mixedCollected)).toContain(`Conversation: ${String(freshResult.conversationId)}`);
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("preserves mixed background results and unlocks the predecessor when one task captures no delta", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const saved = await collectSavedBackground(current, "SAVED FIRST");
    const mixed = await startBackgroundReview(current, {
      target: {},
      tasks: [
        { continue: { conversationId: saved.conversationId } },
        { ...stateTask("fresh"), instructions: "Review fresh carefully." },
      ],
    });
    const { matched: continued, sibling: fresh } = childWithMarker(mixed.children, "SAVED FIRST");
    inspectTarget(continued, "tracked.txt", "REVISED EVIDENCE\n");
    inspectTarget(fresh, "tracked.txt", "REVISED EVIDENCE\n");
    const manager = continued.session.sessionManager;
    vi.spyOn(manager, "getEntries").mockReturnValue(saved.checkpoint.entries as never);
    vi.spyOn(manager, "getLeafId").mockReturnValue(saved.checkpoint.leafId);
    await submitSuccess(continued, "ALPHA SECOND");
    await submitSuccess(fresh, "FRESH RESULT");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    const collected = await current.invoke("agent_result", {
      batchId: mixed.batchId,
      wait: true,
    });
    const [continuedResult, freshResult] = resultsOf(collected);
    expect(continuedResult).toMatchObject({
      status: "completed",
      checkpointUnavailable: "empty-delta",
    });
    expect(continuedResult?.conversationId).toBeUndefined();
    expect(continuedResult?.checkpoint).toBeUndefined();
    expect(freshResult).toMatchObject({
      status: "completed",
      conversationId: expect.stringMatching(/^review-/),
      checkpoint: { parentCheckpointId: null },
    });
    expect(freshResult?.conversationId).not.toBe(saved.conversationId);
    const report = fullReport(collected);
    expect(report).toContain("ALPHA SECOND");
    expect(report).toContain("FRESH RESULT");
    expect(report).not.toContain(`Conversation: ${saved.conversationId}`);

    const retry = await startForegroundFollowUp(current, saved.conversationId);
    const restored = JSON.stringify(retry.child.session.sessionManager.getEntries());
    expect(restored).toContain("SAVED FIRST");
    expect(restored).not.toContain("ALPHA SECOND");
    inspectTarget(retry.child, "tracked.txt", "REVISED EVIDENCE\n");
    await submitSuccess(retry.child, "RETRY SECOND");
    expect(resultsOf((await retry.pending) as { details?: unknown })[0]).toMatchObject({
      status: "completed",
      conversationId: saved.conversationId,
      checkpoint: { parentCheckpointId: saved.checkpoint.checkpointId },
    });
  });

  it("delivers a foreground report without a checkpoint when its parent leaves the branch", async () => {
    const current = await startHarness();
    const saved = await collectSavedBackground(current);
    const followUp = await startForegroundFollowUp(current, saved.conversationId);
    current.manager.resetLeaf();
    await current.pi.emit("session_tree", { type: "session_tree" }, current.ctx);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        tasks: [{ continue: { conversationId: saved.conversationId } }],
      }),
    ).rejects.toThrow(/active Review Follow-up/i);
    inspectTarget(followUp.child);
    await submitSuccess(followUp.child, "OFF BRANCH", [], []);
    const report = await followUp.pending;
    const result = resultsOf(report)[0];
    expect(result).toMatchObject({ status: "completed", summary: "OFF BRANCH" });
    expect(text(report)).not.toContain("Conversation:");
    expect(JSON.stringify(report.structuredContent)).not.toContain(saved.conversationId);
    expect(result).not.toHaveProperty("checkpoint");
  });

  it("requires collection after rewinding to the launch and continues the collected successor", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const saved = await collectSavedBackground(current, "REWIND BASE");
    const beforeLaunch = new Set(current.manager.getBranch().map((entry) => entry.id));
    const successor = await startBackgroundReview(current, {
      target: {},
      tasks: [{ continue: { conversationId: saved.conversationId } }, stateTask("fresh")],
    });
    const launchId = current.manager
      .getBranch()
      .find(
        (entry) =>
          !beforeLaunch.has(entry.id) &&
          entry.type === "message" &&
          entry.message.role === "assistant" &&
          entry.message.content.some(
            (part) => part.type === "toolCall" && part.name === "review_run",
          ),
      )?.id;
    if (!launchId) throw new Error("Missing background launch entry.");
    const continuedChild = childForTask(successor.children, "state");
    const freshChild = childForTask(successor.children, "fresh");
    inspectTarget(continuedChild, "tracked.txt", "REVISED EVIDENCE\n");
    await submitSuccess(continuedChild, "SUCCESSOR REVIEW");
    inspectTarget(freshChild, "tracked.txt", "REVISED EVIDENCE\n");
    await submitSuccess(freshChild, "FRESH SIBLING");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    const mainCollected = await current.invoke("agent_result", {
      batchId: successor.batchId,
      wait: true,
    });
    const mainResults = resultsOf(mainCollected);
    expect(mainResults.map((result) => result.taskId)).toEqual(["state", "fresh"]);
    expect(mainResults[0]).toMatchObject({
      conversationId: saved.conversationId,
      checkpoint: { parentCheckpointId: saved.checkpoint.checkpointId },
    });
    const freshConversation = mainResults[1]?.conversationId as string;
    const freshCheckpoint = mainResults[1]?.checkpoint as {
      checkpointId: string;
      parentCheckpointId: string | null;
    };
    expect(freshCheckpoint).toMatchObject({ parentCheckpointId: null });

    current.manager.branch(launchId);
    await current.pi.emit("session_tree", { type: "session_tree" }, current.ctx);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        tasks: [{ continue: { conversationId: saved.conversationId } }],
      }),
    ).rejects.toThrow(
      expect.objectContaining({ message: expect.stringContaining(successor.batchId) }),
    );
    const restored = await current.invoke("agent_result", { batchId: successor.batchId });
    const successorId = (mainResults[0]?.checkpoint as { checkpointId: string } | undefined)
      ?.checkpointId;
    expect(successorId).toBeTypeOf("string");
    expect(resultsOf(restored)[0]?.checkpoint).toMatchObject({ checkpointId: successorId });
    const fork = await startForegroundFollowUp(current, saved.conversationId);
    const forkEntries = JSON.stringify(fork.child.session.sessionManager.getEntries());
    expect(forkEntries).toContain("REWIND BASE");
    expect(forkEntries).toContain("SUCCESSOR REVIEW");
    inspectTarget(fork.child, "tracked.txt", "REVISED EVIDENCE\n");
    await submitSuccess(fork.child, "FORK ADVANCE", [], []);
    const forkResult = (await fork.pending) as { details?: unknown };
    const forkCheckpoint = resultsOf(forkResult)[0]?.checkpoint as {
      checkpointId: string;
      parentCheckpointId: string | null;
    };
    expect(forkCheckpoint).toMatchObject({ parentCheckpointId: successorId });

    // Re-reading the old batch keeps its report stable and omits only the stale predecessor task.
    const recollected = await current.invoke("agent_result", {
      batchId: successor.batchId,
      wait: true,
    });
    const repeatedReport = fullReport(recollected);
    expect(repeatedReport).toContain("SUCCESSOR REVIEW");
    expect(repeatedReport).toContain("FRESH SIBLING");
    const recollectedResults = resultsOf(recollected);
    expect(recollectedResults.map((result) => result.taskId)).toEqual(["state", "fresh"]);
    expect(recollectedResults[0]?.conversationId).toBe(saved.conversationId);
    expect(recollectedResults[0]?.checkpoint).toBeUndefined();
    expect(recollectedResults[1]).toMatchObject({
      conversationId: freshConversation,
      repeatedCheckpointId: freshCheckpoint.checkpointId,
    });

    // Continuing uses the fork's own advance, while the fresh sibling continues independently.
    const continued = await startForegroundFollowUp(current, saved.conversationId);
    const continuedEntries = JSON.stringify(continued.child.session.sessionManager.getEntries());
    expect(continuedEntries).toContain("FORK ADVANCE");
    expect(continuedEntries).toContain("SUCCESSOR REVIEW");
    inspectTarget(continued.child, "tracked.txt", "REVISED EVIDENCE\n");
    await submitSuccess(continued.child, "FORK CONTINUED", [], []);
    const continuedResult = (await continued.pending) as { details?: unknown };
    expect(resultsOf(continuedResult)[0]).toMatchObject({
      status: "completed",
      conversationId: saved.conversationId,
      checkpoint: { parentCheckpointId: forkCheckpoint.checkpointId },
    });
    const freshFollowUp = await startForegroundFollowUp(current, freshConversation);
    expect(JSON.stringify(freshFollowUp.child.session.sessionManager.getEntries())).toContain(
      "FRESH SIBLING",
    );
    inspectTarget(freshFollowUp.child, "tracked.txt", "REVISED EVIDENCE\n");
    await submitSuccess(freshFollowUp.child, "FRESH CONTINUED");
    const freshResult = (await freshFollowUp.pending) as { details?: unknown };
    expect(resultsOf(freshResult)[0]).toMatchObject({
      status: "completed",
      conversationId: freshConversation,
      checkpoint: { parentCheckpointId: freshCheckpoint.checkpointId },
    });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("scopes a pending background advance to its launch branch and still collects it there", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const saved = await collectSavedBackground(current);
    const successor = await startBackgroundReview(current, {
      target: {},
      tasks: [{ continue: { conversationId: saved.conversationId } }],
    });
    const mainLeaf = current.manager.getLeafId();
    const successorChild = successor.children[0];
    if (!successorChild || !mainLeaf) throw new Error("Missing background successor.");
    inspectTarget(successorChild, "tracked.txt", "SUCCESSOR EVIDENCE\n");
    await submitSuccess(successorChild, "SUCCESSOR DONE");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    current.manager.branch(saved.leaf);
    await current.pi.emit("session_tree", { type: "session_tree" }, current.ctx);
    await expect(current.invoke("agent_result", { batchId: successor.batchId })).rejects.toThrow(
      /branch/i,
    );
    const forkFollowUp = await startForegroundFollowUp(current, saved.conversationId);
    inspectTarget(forkFollowUp.child, "tracked.txt", "FORK EVIDENCE\n");
    await submitSuccess(forkFollowUp.child, "FORK REVIEW");
    expect(resultsOf((await forkFollowUp.pending) as { details?: unknown })[0]).toMatchObject({
      status: "completed",
      conversationId: saved.conversationId,
      checkpoint: { parentCheckpointId: saved.checkpoint.checkpointId },
    });

    current.manager.branch(mainLeaf);
    await current.pi.emit("session_tree", { type: "session_tree" }, current.ctx);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId: saved.conversationId } }],
      }),
    ).rejects.toThrow(/completed background work.*agent_result/i);
    const collected = await current.invoke("agent_result", {
      batchId: successor.batchId,
      wait: true,
    });
    expect(resultsOf(collected)[0]).toMatchObject({
      status: "completed",
      conversationId: saved.conversationId,
      checkpoint: { parentCheckpointId: saved.checkpoint.checkpointId },
    });
  });

  it("keeps a background delivery-gap lock on its launch branch", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const saved = await collectSavedBackground(current);
    const successor = await startBackgroundReview(current, {
      target: {},
      tasks: [{ continue: { conversationId: saved.conversationId } }],
    });
    const mainLeaf = current.manager.getLeafId();
    const successorChild = successor.children[0];
    if (!successorChild || !mainLeaf) throw new Error("Missing background successor.");
    inspectTarget(successorChild, "tracked.txt", "GAP EVIDENCE\n");
    await submitSuccess(successorChild, "GAP SUCCESSOR");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    const stripped = await current.invoke(
      "agent_result",
      { batchId: successor.batchId, wait: true },
      { resultHook: stripCheckpoints },
    );
    expect(resultsOf(stripped)[0]?.conversationId).toBe(saved.conversationId);
    const storedStripped = current.manager
      .getBranch()
      .filter(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolName === "agent_result",
      )
      .at(-1);
    const storedTasks =
      storedStripped?.type === "message" && storedStripped.message.role === "toolResult"
        ? (storedStripped.message.details as { results?: Array<{ checkpoint?: unknown }> }).results
        : undefined;
    expect(storedTasks?.[0]?.checkpoint).toBeUndefined();

    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId: saved.conversationId } }],
      }),
    ).rejects.toThrow(/not stored yet/i);
    current.manager.branch(saved.leaf);
    await current.pi.emit("session_tree", { type: "session_tree" }, current.ctx);
    const forkFollowUp = await startForegroundFollowUp(current, saved.conversationId);
    inspectTarget(forkFollowUp.child, "tracked.txt", "GAP EVIDENCE\n");
    await submitSuccess(forkFollowUp.child, "GAP FORK");
    expect(resultsOf((await forkFollowUp.pending) as { details?: unknown })[0]).toMatchObject({
      status: "completed",
      conversationId: saved.conversationId,
      checkpoint: { parentCheckpointId: saved.checkpoint.checkpointId },
    });

    current.manager.branch(mainLeaf);
    await current.pi.emit("session_tree", { type: "session_tree" }, current.ctx);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId: saved.conversationId } }],
      }),
    ).rejects.toThrow(/completed background work.*agent_result/i);
    const retried = await current.invoke("agent_result", { batchId: successor.batchId });
    expect(resultsOf(retried)[0]).toMatchObject({
      status: "completed",
      conversationId: saved.conversationId,
      checkpoint: { parentCheckpointId: saved.checkpoint.checkpointId },
    });
  });
});
