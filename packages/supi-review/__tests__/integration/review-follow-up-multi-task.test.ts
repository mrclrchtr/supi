import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundHarness, ControlledChild } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  finding,
  type ReviewHarnessExtras,
  reviewerInputsForChild,
  reviewHarness,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { changeTask, createReviewFollowUpHelpers, stateTask } from "../helpers/review-follow-up.ts";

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
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const { inspectTarget, resultsOf, reviewRunEntries, startReview, submitSuccess } =
  createReviewFollowUpHelpers(sdk);

async function startHarness(options: ReviewHarnessExtras = {}): Promise<BackgroundHarness> {
  harness = await reviewHarness(sdk, {}, options);
  return harness;
}

async function startMultiReview(
  current: BackgroundHarness,
  params: Record<string, unknown>,
): Promise<{ pending: Promise<unknown>; children: ControlledChild[] }> {
  const startIndex = current.children.length;
  const taskCount = (params.tasks as unknown[]).length;
  const pending = current.invoke("review_run", { mode: "foreground", ...params });
  await waitForReviewers(current, taskCount, pending);
  return { pending, children: current.children.slice(startIndex) };
}

function childWithHistory(children: readonly ControlledChild[], marker: string): ControlledChild {
  const child = children.find((candidate) =>
    JSON.stringify(candidate.session.sessionManager.getEntries()).includes(marker),
  );
  if (!child) throw new Error(`Missing Reviewer child with history ${JSON.stringify(marker)}.`);
  return child;
}

describe("multi-task Review Follow-up selection", () => {
  it("runs a continued change review beside a fresh sibling on the pinned target with current criteria only", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    writeFileSync(join(cwd, "rules.md"), "# Rules\nOLD RULE\n");
    git(cwd, "add", "rules.md");
    git(cwd, "commit", "-m", "criteria");
    const originalBase = git(cwd, "rev-parse", "HEAD");
    git(cwd, "branch", "-f", "review-base", originalBase);

    const first = await startReview(
      current,
      {
        target: { workingTree: { from: "review-base" } },
        tasks: [{ ...changeTask("alpha"), sources: [{ path: "rules.md" }] }],
      },
      0,
    );
    inspectTarget(first.child, "tracked.txt", "frozen\n");
    await submitSuccess(first.child, "FIRST REVIEW", [finding]);
    const fresh = await first.pending;
    const firstResult = resultsOf(fresh)[0];
    if (!firstResult) throw new Error("Missing first Review result.");
    const conversationId = firstResult.conversationId as string;
    const firstCheckpoint = firstResult.checkpoint as {
      checkpointId: string;
      assignment: unknown;
    };
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    writeFileSync(join(cwd, "tracked.txt"), "revised\n");
    writeFileSync(join(cwd, "rules.md"), "# Rules\nNEW RULE\n");
    git(cwd, "add", "tracked.txt", "rules.md");
    git(cwd, "commit", "-m", "revised");

    const { pending, children } = await startMultiReview(current, {
      target: {},
      tasks: [
        { continue: { conversationId } },
        {
          ...changeTask("fresh"),
          instructions: "Review fresh carefully.",
          sources: [{ path: "rules.md" }],
        },
      ],
    });
    const alphaChild = childWithHistory(children, "FIRST REVIEW");
    const freshChild = children.find((child) => child !== alphaChild);
    if (!freshChild) throw new Error("Missing fresh Reviewer child.");
    const alphaWorkspace = reviewerInputsForChild(sdk, alphaChild).inputs.cwd;
    const freshWorkspace = reviewerInputsForChild(sdk, freshChild).inputs.cwd;
    expect(freshWorkspace).toBe(alphaWorkspace);
    expect(readFileSync(join(alphaWorkspace, "tracked.txt"), "utf8")).toBe("revised\n");
    expect(reviewWorktrees(cwd)).toHaveLength(1);

    const alphaPrompt = alphaChild.session.prompt.mock.calls[0]?.[0] as string;
    const freshPrompt = freshChild.session.prompt.mock.calls[0]?.[0] as string;
    expect(alphaPrompt).toContain("Review alpha carefully.");
    expect(alphaPrompt).toContain("NEW RULE");
    expect(alphaPrompt).not.toContain("OLD RULE");
    expect(alphaPrompt).toContain(finding.title);
    expect(freshPrompt).toContain("Review fresh carefully.");
    expect(freshPrompt).toContain("NEW RULE");
    expect(freshPrompt).not.toContain("OLD RULE");
    expect(freshPrompt).not.toContain(finding.title);
    expect(JSON.stringify(alphaChild.session.sessionManager.getEntries())).toContain(
      "FIRST REVIEW",
    );
    const freshEntries = JSON.stringify(freshChild.session.sessionManager.getEntries());
    expect(freshEntries).not.toContain("FIRST REVIEW");
    expect(freshEntries).not.toContain("Review alpha carefully.");

    inspectTarget(alphaChild, "tracked.txt", "revised\n");
    await submitSuccess(
      alphaChild,
      "SECOND REVIEW",
      [],
      [
        {
          reference: "F1",
          disposition: "resolved",
          explanation: "Verified the revised value.",
        },
      ],
    );
    inspectTarget(freshChild, "tracked.txt", "revised\n");
    await submitSuccess(freshChild, "FRESH REVIEW");

    const second = await pending;
    const results = resultsOf(second as { details?: unknown });
    const alphaResult = results[0];
    const freshResult = results[1];
    if (!alphaResult || !freshResult) throw new Error("Missing multi-task Review results.");
    expect(results.map((result) => result.taskId)).toEqual(["alpha", "fresh"]);
    expect(alphaResult).toMatchObject({
      status: "completed",
      verdict: "pass",
      conversationId,
      criteriaChanges: [
        expect.objectContaining({ kind: "criteria-file", path: "rules.md", status: "changed" }),
      ],
      checkpoint: { parentCheckpointId: firstCheckpoint.checkpointId },
    });
    expect((alphaResult.checkpoint as { assignment?: unknown }).assignment).toEqual(
      firstCheckpoint.assignment,
    );
    expect(freshResult).toMatchObject({
      status: "completed",
      verdict: "pass",
      checkpoint: { parentCheckpointId: null },
    });
    expect(freshResult.criteriaChanges).toBeUndefined();
    expect(freshResult.conversationId).not.toBe(conversationId);
    expect((freshResult.checkpoint as { assignment?: unknown }).assignment).toMatchObject({
      task: { id: "fresh" },
      resolvedTarget: { fromCommit: originalBase },
    });
    const report = text(second as { content: { type: string; text?: string }[] });
    expect(alphaResult).toMatchObject({ summary: "SECOND REVIEW" });
    expect(freshResult).toMatchObject({ summary: "FRESH REVIEW" });
    expect(report).toContain(`Conversation: ${conversationId}`);
    expect(
      (second as { details?: { snapshot?: { target?: { fromCommit?: string } } } }).details
        ?.snapshot?.target?.fromCommit,
    ).toBe(originalBase);
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("runs independent continued reviews together with isolated histories and verdicts", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const alphaFinding = { ...finding, title: "Alpha issue" };
    const betaFinding = { ...finding, title: "Beta issue" };
    const firstAlpha = await startReview(current, { target: {}, tasks: [stateTask("alpha")] }, 0);
    inspectTarget(firstAlpha.child);
    await submitSuccess(firstAlpha.child, "ALPHA HISTORY", [alphaFinding]);
    const freshAlpha = await firstAlpha.pending;
    const alphaConversation = resultsOf(freshAlpha)[0]?.conversationId as string;
    const alphaCheckpoint = resultsOf(freshAlpha)[0]?.checkpoint as { checkpointId: string };

    const firstBeta = await startReview(current, { target: {}, tasks: [stateTask("beta")] }, 1);
    inspectTarget(firstBeta.child);
    await submitSuccess(firstBeta.child, "BETA HISTORY", [betaFinding]);
    const freshBeta = await firstBeta.pending;
    const betaConversation = resultsOf(freshBeta)[0]?.conversationId as string;
    const betaCheckpoint = resultsOf(freshBeta)[0]?.checkpoint as { checkpointId: string };
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    writeFileSync(join(cwd, "tracked.txt"), "marker = 3\n");
    const { pending, children } = await startMultiReview(current, {
      target: {},
      tasks: [
        { continue: { conversationId: alphaConversation } },
        { continue: { conversationId: betaConversation } },
      ],
    });
    const alphaChild = childWithHistory(children, "ALPHA HISTORY");
    const betaChild = childWithHistory(children, "BETA HISTORY");
    const alphaWorkspace = reviewerInputsForChild(sdk, alphaChild).inputs.cwd;
    expect(reviewerInputsForChild(sdk, betaChild).inputs.cwd).toBe(alphaWorkspace);
    expect(readFileSync(join(alphaWorkspace, "tracked.txt"), "utf8")).toBe("marker = 3\n");
    expect(reviewWorktrees(cwd)).toHaveLength(1);

    const alphaEntries = JSON.stringify(alphaChild.session.sessionManager.getEntries());
    const betaEntries = JSON.stringify(betaChild.session.sessionManager.getEntries());
    expect(alphaEntries).toContain("ALPHA HISTORY");
    expect(alphaEntries).not.toContain("BETA HISTORY");
    expect(alphaEntries).not.toContain("Beta issue");
    expect(betaEntries).toContain("BETA HISTORY");
    expect(betaEntries).not.toContain("ALPHA HISTORY");
    expect(betaEntries).not.toContain("Alpha issue");
    const alphaPrompt = alphaChild.session.prompt.mock.calls[0]?.[0] as string;
    const betaPrompt = betaChild.session.prompt.mock.calls[0]?.[0] as string;
    expect(alphaPrompt).toContain("Review alpha carefully.");
    expect(alphaPrompt).toContain("Alpha issue");
    expect(alphaPrompt).not.toContain("Beta issue");
    expect(betaPrompt).toContain("Review beta carefully.");
    expect(betaPrompt).toContain("Beta issue");
    expect(betaPrompt).not.toContain("Alpha issue");

    inspectTarget(alphaChild);
    await submitSuccess(
      alphaChild,
      "ALPHA SECOND",
      [],
      [{ reference: "F1", disposition: "resolved", explanation: "Verified the alpha fix." }],
    );
    inspectTarget(betaChild);
    await submitSuccess(
      betaChild,
      "BETA SECOND",
      [],
      [
        {
          reference: "F1",
          disposition: "unverified",
          explanation: "Could not verify the beta fix.",
        },
      ],
    );
    const second = await pending;
    const results = resultsOf(second as { details?: unknown });
    expect(results.map((result) => result.taskId)).toEqual(["alpha", "beta"]);
    expect(results[0]).toMatchObject({
      status: "completed",
      verdict: "pass",
      conversationId: alphaConversation,
      obligations: [],
      checkpoint: { parentCheckpointId: alphaCheckpoint.checkpointId },
    });
    expect(results[1]).toMatchObject({
      status: "completed",
      verdict: "incomplete",
      conversationId: betaConversation,
      obligations: [expect.objectContaining({ reference: "F1" })],
      checkpoint: { parentCheckpointId: betaCheckpoint.checkpointId },
    });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("rejects conflicting scopes, task ids, and all-state from before starting reviewers", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    writeFileSync(join(cwd, "other.txt"), "other\n");
    git(cwd, "add", "other.txt");
    git(cwd, "commit", "-m", "other file");

    const firstAlpha = await startReview(
      current,
      { target: {}, paths: ["tracked.txt"], tasks: [stateTask("alpha")] },
      0,
    );
    inspectTarget(firstAlpha.child);
    await submitSuccess(firstAlpha.child, "ALPHA FIRST");
    const freshAlpha = await firstAlpha.pending;
    const alphaConversation = resultsOf(freshAlpha)[0]?.conversationId as string;
    const alphaCheckpoint = resultsOf(freshAlpha)[0]?.checkpoint as { checkpointId: string };

    const firstBeta = await startReview(
      current,
      { target: {}, paths: ["other.txt"], tasks: [stateTask("beta")] },
      1,
    );
    inspectTarget(firstBeta.child, "other.txt", "other\n");
    await submitSuccess(firstBeta.child, "BETA FIRST");
    const freshBeta = await firstBeta.pending;
    const betaConversation = resultsOf(freshBeta)[0]?.conversationId as string;
    const children = current.children.length;
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [
          { continue: { conversationId: alphaConversation } },
          { continue: { conversationId: betaConversation } },
        ],
      }),
    ).rejects.toThrow(/same Review Scope|preserve.*Review Scope/i);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        paths: ["tracked.txt"],
        tasks: [
          { continue: { conversationId: alphaConversation } },
          { continue: { conversationId: betaConversation } },
        ],
      }),
    ).rejects.toThrow(/preserve.*Review Scope/i);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId: alphaConversation } }, stateTask("alpha")],
      }),
    ).rejects.toThrow(/unique/i);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [
          { continue: { conversationId: alphaConversation } },
          { continue: { conversationId: alphaConversation } },
        ],
      }),
    ).rejects.toThrow(/unique/i);
    const head = git(cwd, "rev-parse", "HEAD");
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: { committed: { from: head } },
        tasks: [{ continue: { conversationId: alphaConversation } }, stateTask("fresh")],
      }),
    ).rejects.toThrow(/all-state tasks must not set from/i);
    expect(current.children).toHaveLength(children);
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    const retry = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId: alphaConversation } }] },
      children,
    );
    inspectTarget(retry.child);
    await submitSuccess(retry.child, "ALPHA AFTER REJECTS");
    const completed = await retry.pending;
    expect(resultsOf(completed)[0]).toMatchObject({
      status: "completed",
      conversationId: alphaConversation,
      checkpoint: { parentCheckpointId: alphaCheckpoint.checkpointId },
    });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("rejects different original pins and repository roots before starting reviewers", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const firstBase = git(cwd, "rev-parse", "HEAD");
    git(cwd, "branch", "-f", "base-a", firstBase);
    const first = await startReview(
      current,
      { target: { workingTree: { from: "base-a" } }, tasks: [changeTask("alpha")] },
      0,
    );
    inspectTarget(first.child, "tracked.txt", "frozen\n");
    await submitSuccess(first.child, "ALPHA PIN");
    const freshAlpha = await first.pending;
    const alphaConversation = resultsOf(freshAlpha)[0]?.conversationId as string;

    git(cwd, "add", "tracked.txt");
    git(cwd, "commit", "-m", "frozen commit");
    const secondBase = git(cwd, "rev-parse", "HEAD");
    writeFileSync(join(cwd, "tracked.txt"), "revised\n");
    const second = await startReview(
      current,
      { target: { workingTree: { from: secondBase } }, tasks: [changeTask("beta")] },
      1,
    );
    inspectTarget(second.child, "tracked.txt", "revised\n");
    await submitSuccess(second.child, "BETA PIN");
    const freshBeta = await second.pending;
    const betaConversation = resultsOf(freshBeta)[0]?.conversationId as string;
    const children = current.children.length;
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [
          { continue: { conversationId: alphaConversation } },
          { continue: { conversationId: betaConversation } },
        ],
      }),
    ).rejects.toThrow(/must share the original before commit/i);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: { workingTree: { from: secondBase } },
        tasks: [{ continue: { conversationId: alphaConversation } }, changeTask("fresh")],
      }),
    ).rejects.toThrow(/must preserve the original before commit|different base/i);
    expect(current.children).toHaveLength(children);
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    const stored = reviewRunEntries(current).find((entry) => {
      if (entry.type !== "message" || entry.message.role !== "toolResult") return false;
      const results = (entry.message.details as { results?: Array<{ conversationId?: string }> })
        .results;
      return results?.[0]?.conversationId === alphaConversation;
    });
    if (stored?.type !== "message" || stored.message.role !== "toolResult") {
      throw new Error("Missing stored alpha Review result.");
    }
    const checkpoint = (
      stored.message.details as {
        results: Array<{ checkpoint: { assignment: { repositoryRoot: string } } }>;
      }
    ).results[0]?.checkpoint;
    if (!checkpoint) throw new Error("Missing stored alpha checkpoint.");
    checkpoint.assignment.repositoryRoot = `${cwd}-other`;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId: alphaConversation } }],
      }),
    ).rejects.toThrow(/same repository as the original Review Task/i);
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [
          { continue: { conversationId: alphaConversation } },
          { continue: { conversationId: betaConversation } },
        ],
      }),
    ).rejects.toThrow(/same repository/i);
    expect(current.children).toHaveLength(children);
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("keeps checkpoints and claims independent when a sibling follow-up fails", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const firstAlpha = await startReview(current, { target: {}, tasks: [stateTask("alpha")] }, 0);
    inspectTarget(firstAlpha.child);
    await submitSuccess(firstAlpha.child, "ALPHA FIRST");
    const freshAlpha = await firstAlpha.pending;
    const alphaConversation = resultsOf(freshAlpha)[0]?.conversationId as string;
    const alphaCheckpoint = resultsOf(freshAlpha)[0]?.checkpoint as { checkpointId: string };

    const firstBeta = await startReview(current, { target: {}, tasks: [stateTask("beta")] }, 1);
    inspectTarget(firstBeta.child);
    await submitSuccess(firstBeta.child, "BETA FIRST");
    const freshBeta = await firstBeta.pending;
    const betaConversation = resultsOf(freshBeta)[0]?.conversationId as string;
    const betaCheckpoint = resultsOf(freshBeta)[0]?.checkpoint as { checkpointId: string };

    writeFileSync(join(cwd, "tracked.txt"), "marker = 4\n");
    const { pending, children } = await startMultiReview(current, {
      target: {},
      tasks: [
        { continue: { conversationId: alphaConversation } },
        { continue: { conversationId: betaConversation } },
      ],
    });
    const alphaChild = childWithHistory(children, "ALPHA FIRST");
    const betaChild = childWithHistory(children, "BETA FIRST");
    inspectTarget(alphaChild);
    await submitSuccess(alphaChild, "ALPHA SECOND");
    betaChild.finish("No structured submission.");
    const completed = await pending;
    const results = resultsOf(completed as { details?: unknown });
    expect(results[0]).toMatchObject({
      status: "completed",
      conversationId: alphaConversation,
      checkpoint: { parentCheckpointId: alphaCheckpoint.checkpointId },
    });
    const alphaSecond = results[0]?.checkpoint as { checkpointId: string };
    expect(results[1]).toMatchObject({
      status: "failed",
      taskId: "beta",
    });
    expect(results[1]?.checkpoint).toBeUndefined();
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    const retryBeta = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId: betaConversation } }] },
      current.children.length,
    );
    inspectTarget(retryBeta.child);
    await submitSuccess(retryBeta.child, "BETA RETRY");
    const betaRetried = await retryBeta.pending;
    expect(resultsOf(betaRetried)[0]).toMatchObject({
      status: "completed",
      conversationId: betaConversation,
      checkpoint: { parentCheckpointId: betaCheckpoint.checkpointId },
    });

    const nextAlpha = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId: alphaConversation } }] },
      current.children.length,
    );
    inspectTarget(nextAlpha.child);
    await submitSuccess(nextAlpha.child, "ALPHA THIRD");
    const alphaThird = await nextAlpha.pending;
    expect(resultsOf(alphaThird)[0]).toMatchObject({
      status: "completed",
      conversationId: alphaConversation,
      checkpoint: { parentCheckpointId: alphaSecond.checkpointId },
    });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("blocks conflicting claims atomically and releases earlier claims", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const firstAlpha = await startReview(current, { target: {}, tasks: [stateTask("alpha")] }, 0);
    inspectTarget(firstAlpha.child);
    await submitSuccess(firstAlpha.child, "ALPHA FIRST");
    const freshAlpha = await firstAlpha.pending;
    const alphaConversation = resultsOf(freshAlpha)[0]?.conversationId as string;

    const firstBeta = await startReview(current, { target: {}, tasks: [stateTask("beta")] }, 1);
    inspectTarget(firstBeta.child);
    await submitSuccess(firstBeta.child, "BETA FIRST");
    const freshBeta = await firstBeta.pending;
    const betaConversation = resultsOf(freshBeta)[0]?.conversationId as string;

    const activeBeta = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId: betaConversation } }] },
      2,
    );
    const children = current.children.length;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [
          { continue: { conversationId: alphaConversation } },
          { continue: { conversationId: betaConversation } },
        ],
      }),
    ).rejects.toThrow(/active Review Follow-up/i);
    expect(current.children).toHaveLength(children);

    const alphaFollowUp = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId: alphaConversation } }] },
      children,
    );
    inspectTarget(alphaFollowUp.child);
    await submitSuccess(alphaFollowUp.child, "ALPHA SECOND");
    inspectTarget(activeBeta.child);
    await submitSuccess(activeBeta.child, "BETA SECOND");
    await expect(alphaFollowUp.pending).resolves.toMatchObject({
      details: { results: [expect.objectContaining({ status: "completed" })] },
    });
    await expect(activeBeta.pending).resolves.toMatchObject({
      details: { results: [expect.objectContaining({ status: "completed" })] },
    });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });
});
