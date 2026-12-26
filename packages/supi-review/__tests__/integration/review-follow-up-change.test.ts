import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configureDebugRegistry } from "@mrclrchtr/supi-core/debug";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSavedReviewConversations } from "../../src/tool/review_run/checkpoint-record.ts";
import {
  finding,
  fullReport,
  type ReviewHarnessExtras,
  reviewerInputsForChild,
  reviewHarness,
} from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { changeTask, createReviewFollowUpHelpers } from "../helpers/review-follow-up.ts";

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
  configureDebugRegistry({ enabled: false, agentRunRetrospectivesEnabled: false });
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const { inspectTarget, resultsOf, reviewRunEntries, startReview, submit, submitSuccess } =
  createReviewFollowUpHelpers(sdk);

async function startHarness(options: ReviewHarnessExtras = {}): Promise<BackgroundHarness> {
  harness = await reviewHarness(sdk, {}, options);
  return harness;
}

describe("Change Review Follow-ups", () => {
  it("restores each branch's actual full assessment independently of the original assignment", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const base = git(cwd, "rev-parse", "HEAD");
    git(cwd, "add", "tracked.txt");
    git(cwd, "commit", "-m", "first change");
    const before = git(cwd, "rev-parse", "HEAD");
    const first = await startReview(
      current,
      { target: { committed: { from: base } }, tasks: [changeTask()] },
      0,
    );
    inspectTarget(first.child, "tracked.txt", "frozen\n");
    await submitSuccess(first.child, "FIRST REVIEW");
    const conversationId = resultsOf(await first.pending)[0]?.conversationId;
    const branch = reviewRunEntries(current);

    writeFileSync(join(cwd, "tracked.txt"), "fixed\n");
    git(cwd, "commit", "-am", "second change");
    const after = git(cwd, "rev-parse", "HEAD");
    const second = await startReview(current, { tasks: [{ continue: { conversationId } }] }, 1);
    inspectTarget(second.child, "tracked.txt", "fixed\n");
    writeFileSync(join(cwd, "tracked.txt"), "later edit\n");
    await submitSuccess(second.child, "SECOND REVIEW");
    await second.pending;

    const original = readSavedReviewConversations(branch).conversations[0]?.latest;
    const latest = readSavedReviewConversations(reviewRunEntries(current)).conversations[0]?.latest;
    expect(original?.round).toMatchObject({
      target: { fromCommit: base, toCommit: before },
      matchesCommit: true,
      lastFullCheckpointId: original?.checkpointId,
    });
    expect(latest?.assignment).toEqual(original?.assignment);
    expect(latest?.round).toMatchObject({
      target: { fromCommit: base, toCommit: after, includeUncommittedChanges: true },
      matchesCommit: true,
      lastFullCheckpointId: latest?.checkpointId,
    });

    const entry = reviewRunEntries(current).at(-1);
    if (entry?.type !== "message" || entry.message.role !== "toolResult")
      throw new Error("Missing result");
    const saved = resultsOf(entry.message)[0]?.checkpoint as {
      version: number;
      checkpointId: string;
      result: Record<string, unknown>;
      round?: { lastFullCheckpointId: string };
    };
    if (!saved.round) throw new Error("Missing snapshot");
    saved.round.lastFullCheckpointId = "wrong-round";
    const restore = () => readSavedReviewConversations(reviewRunEntries(current)).conversations[0];
    const tasks = [{ continue: { conversationId } }];
    await expect(current.invoke("review_run", { mode: "foreground", tasks })).rejects.toThrow(
      /snapshot/i,
    );
    saved.round.lastFullCheckpointId = saved.checkpointId;
    for (const version of [3, 2]) {
      saved.version = version;
      if (version === 2) delete saved.round;
      expect(restore()?.latest?.version).toBe(version);
      expect(restore()?.unavailableReason).toBeUndefined();
      for (const copy of [saved.result, resultsOf(entry.message)[0] as Record<string, unknown>]) {
        copy.outcome = "verified";
        expect(restore()?.unavailableReason).toMatch(/checkpoint/i);
        delete copy.outcome;
      }
    }
    expect(restore()?.latest?.checkpointId).toBe(latest?.checkpointId);
    expect(restore()?.latest?.round).toBeUndefined();
    const third = await startReview(current, { tasks }, 2);
    inspectTarget(third.child, "tracked.txt", "later edit\n");
    await submitSuccess(third.child, "THIRD REVIEW");
    expect(resultsOf(await third.pending)[0]?.checkpoint).toMatchObject({
      round: { matchesCommit: false },
    });
  });

  it("pins the original base after its ref moves and reports a new blocker in a changed caller", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    writeFileSync(join(cwd, "callee.ts"), "export function callee() { return 1; }\n");
    writeFileSync(
      join(cwd, "caller.ts"),
      'import { callee } from "./callee";\nexport function caller() { return callee(); }\n',
    );
    git(cwd, "add", "callee.ts", "caller.ts");
    git(cwd, "commit", "-m", "base files");
    const originalBase = git(cwd, "rev-parse", "HEAD");
    git(cwd, "branch", "-f", "review-base", originalBase);
    writeFileSync(join(cwd, "callee.ts"), "export function callee() { return 2; }\n");

    const first = await startReview(
      current,
      { target: { workingTree: { from: "review-base" } }, tasks: [changeTask()] },
      0,
    );
    inspectTarget(first.child, "callee.ts", "export function callee() { return 2; }\n");
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const firstResult = resultsOf(fresh)[0];
    if (!firstResult) throw new Error("Missing fresh Review result.");
    const conversationId = firstResult.conversationId as string;
    const firstCheckpoint = firstResult.checkpoint as { checkpointId: string };
    const firstAssignment = (firstResult.checkpoint as { assignment?: Record<string, unknown> })
      .assignment;
    const originalDetails = JSON.stringify(
      (reviewRunEntries(current).at(-1) as { message?: { details?: unknown } } | undefined)?.message
        ?.details,
    );
    const firstWorkspace = reviewerInputsForChild(sdk, first.child).inputs.cwd;
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    // Fix the caller while leaving the callee untouched, then move the original base ref.
    writeFileSync(
      join(cwd, "caller.ts"),
      'import { callee } from "./callee";\nexport function caller() { return callee(1); }\n',
    );
    git(cwd, "add", "callee.ts");
    git(cwd, "commit", "-m", "moved base");
    git(cwd, "branch", "-f", "review-base", "HEAD");
    const movedBase = git(cwd, "rev-parse", "HEAD");
    expect(movedBase).not.toBe(originalBase);

    const second = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const secondWorkspace = reviewerInputsForChild(sdk, second.child).inputs.cwd;
    expect(secondWorkspace).not.toBe(firstWorkspace);
    expect(readFileSync(join(secondWorkspace, "callee.ts"), "utf8")).toContain("return 2");
    expect(readFileSync(join(secondWorkspace, "caller.ts"), "utf8")).toContain("callee(1)");
    expect(reviewWorktrees(cwd)).toHaveLength(1);
    const restored = JSON.stringify(second.child.session.sessionManager.getEntries());
    expect(restored).toContain("FIRST REVIEW");
    const prompt = second.child.session.prompt.mock.calls[0]?.[0] as string;
    expect(prompt).toContain(originalBase);
    expect(prompt).toContain(movedBase);
    expect(prompt).toContain("caller.ts");
    expect(prompt).toContain("callee.ts");

    inspectTarget(
      second.child,
      "caller.ts",
      'import { callee } from "./callee";\nexport function caller() { return callee(1); }\n',
    );
    const blocker = {
      ...finding,
      title: "Caller passes an unexpected argument",
      description: "caller.ts calls callee with an argument that callee does not accept.",
      location: { path: "caller.ts", startLine: 2, endLine: 2 },
    };
    const submitted = await submit(second.child, "SECOND REVIEW", [blocker]);
    expect(submitted).toMatchObject({ details: { summary: "SECOND REVIEW" } });
    second.child.finish("SECOND REVIEW");
    const followUp = await second.pending;
    const followResults = resultsOf(followUp);
    expect(followResults[0]).toMatchObject({
      status: "completed",
      verdict: "issues",
      conversationId,
      findings: [expect.objectContaining({ title: "Caller passes an unexpected argument" })],
      checkpoint: { parentCheckpointId: firstCheckpoint.checkpointId },
    });
    expect(followResults[0]?.checkpoint).toMatchObject({
      assignment: firstAssignment,
      round: { matchesCommit: false },
    });
    const snapshot = (
      followUp.details as {
        snapshot?: {
          target?: { fromCommit?: string; toCommit?: string };
          changes?: Array<{ path: string }>;
        };
      }
    ).snapshot;
    expect(snapshot?.target).toMatchObject({ fromCommit: originalBase, toCommit: movedBase });
    expect(snapshot?.changes?.map((change) => change.path)).toEqual(
      expect.arrayContaining(["callee.ts", "caller.ts"]),
    );
    expect(fullReport(followUp)).toContain("SECOND REVIEW");
    expect(reviewWorktrees(cwd)).toHaveLength(0);
    const originalAfter = reviewRunEntries(current).at(-2);
    const originalAfterDetails =
      originalAfter?.type === "message"
        ? (originalAfter.message as { details?: unknown }).details
        : undefined;
    expect(JSON.stringify(originalAfterDetails)).toBe(originalDetails);
  });

  it("rejects a different base and an empty change while keeping the checkpoint usable", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    writeFileSync(join(cwd, "sentinel.txt"), "base\n");
    git(cwd, "add", "sentinel.txt");
    git(cwd, "commit", "-m", "second base");
    const originalBase = git(cwd, "rev-parse", "HEAD");
    git(cwd, "branch", "-f", "review-base", originalBase);

    const first = await startReview(
      current,
      { target: { workingTree: { from: "review-base" } }, tasks: [changeTask()] },
      0,
    );
    inspectTarget(first.child, "tracked.txt", "frozen\n");
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const firstResult = resultsOf(fresh)[0];
    if (!firstResult) throw new Error("Missing fresh Review result.");
    const conversationId = firstResult.conversationId as string;
    const firstCheckpointId = (firstResult.checkpoint as { checkpointId: string }).checkpointId;
    const children = current.children.length;

    git(cwd, "add", "tracked.txt");
    git(cwd, "commit", "-m", "moved base");
    git(cwd, "branch", "-f", "review-base", "HEAD");
    expect(git(cwd, "rev-parse", "HEAD")).not.toBe(originalBase);
    for (const [from, reason] of [
      ["review-base", /different base/i],
      ["token=private-revision", /could not resolve/i],
    ] as const) {
      const rejected = current.invoke("review_run", {
        mode: "foreground",
        target: { workingTree: { from } },
        tasks: [{ continue: { conversationId } }],
      });
      await expect(rejected).rejects.toThrow(reason);
      await expect(rejected).rejects.not.toThrow(from);
      await expect(rejected).rejects.toThrow(originalBase);
      await expect(rejected).rejects.toThrow(/omit.*from/i);
    }
    expect(current.children).toHaveLength(children);
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: { committed: { to: originalBase } },
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/non-empty canonical change/i);
    expect(current.children).toHaveLength(children);
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    writeFileSync(join(cwd, "tracked.txt"), "revised\n");
    git(cwd, "add", "tracked.txt");
    git(cwd, "commit", "-m", "fix");
    const fixedCommit = git(cwd, "rev-parse", "HEAD");
    const retry = await startReview(
      current,
      { target: { committed: { to: "HEAD" } }, tasks: [{ continue: { conversationId } }] },
      children,
    );
    expect(
      readFileSync(
        join(reviewerInputsForChild(sdk, retry.child).inputs.cwd, "tracked.txt"),
        "utf8",
      ),
    ).toBe("revised\n");
    inspectTarget(retry.child, "tracked.txt", "revised\n");
    await submitSuccess(retry.child, "SECOND REVIEW");
    const completed = await retry.pending;
    expect(resultsOf(completed)[0]).toMatchObject({
      status: "completed",
      verdict: "pass",
      conversationId,
      checkpoint: { parentCheckpointId: firstCheckpointId },
    });
    expect((completed.details as { snapshot?: { target?: unknown } }).snapshot?.target).toEqual({
      fromCommit: originalBase,
      toCommit: fixedCommit,
      includeUncommittedChanges: false,
    });
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("reports a missing checkpoint rather than an inexact commit after losing the parent", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const from = git(cwd, "rev-parse", "HEAD");
    git(cwd, "commit", "-am", "review target");
    const target = { committed: { from } };
    const first = await startReview(current, { target, tasks: [changeTask()] }, 0);
    inspectTarget(first.child, "tracked.txt", "frozen\n");
    await submitSuccess(first.child, "FIRST REVIEW");
    const conversationId = resultsOf(await first.pending)[0]?.conversationId;
    const next = await startReview(
      current,
      { target, tasks: [{ continue: { conversationId } }] },
      1,
    );
    current.manager.resetLeaf();
    await current.pi.emit("session_tree", { type: "session_tree" }, current.ctx);
    inspectTarget(next.child, "tracked.txt", "frozen\n");
    await submitSuccess(next.child, "SECOND REVIEW");
    expect((await next.pending).details).toMatchObject({
      verificationUnavailable: expect.stringMatching(/checkpoint unavailable/i),
    });
  });

  it("rejects an unavailable original before commit explicitly", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [changeTask()] }, 0);
    inspectTarget(first.child, "tracked.txt", "frozen\n");
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const entry = reviewRunEntries(current).at(-1);
    if (entry?.type !== "message" || entry.message.role !== "toolResult") {
      throw new Error("Missing stored Review result.");
    }
    const task = resultsOf(entry.message)[0] as {
      checkpoint: { assignment: { resolvedTarget: { fromCommit?: string } } };
    };
    task.checkpoint.assignment.resolvedTarget.fromCommit = "f".repeat(40);
    const children = current.children.length;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/original before commit.*unavailable/i);
    expect(current.children).toHaveLength(children);
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
  });

  it("requires current evidence during change follow-up recovery and keeps the checkpoint usable", async () => {
    harness = await reviewHarness(sdk, { recoveryModel: "test/fallback" });
    const current = harness;
    writeFileSync(
      join(current.ctx.cwd, ".pi/settings.json"),
      JSON.stringify({ enabledModels: ["test/fallback"] }),
    );
    if (!current.ctx.model) throw new Error("Missing test model");
    const fallback = { ...current.ctx.model, id: "fallback" };
    current.ctx.modelRegistry.getAvailable = () => [fallback];

    const first = await startReview(current, { target: {}, tasks: [changeTask()] }, 0);
    inspectTarget(first.child, "../target.diff", "@@ -1 +1 @@\n-base\n+frozen\n");
    await submitSuccess(first.child, "FIRST CHANGE REVIEW");
    const fresh = await first.pending;
    const firstResult = resultsOf(fresh)[0];
    if (!firstResult) throw new Error("Missing fresh Review result.");
    const conversationId = firstResult.conversationId as string;
    const firstCheckpointId = (firstResult.checkpoint as { checkpointId: string }).checkpointId;
    writeFileSync(join(current.ctx.cwd, "tracked.txt"), "revised\n");

    const attempt = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    attempt.child.finish("Attempted without current evidence.");
    await vi.waitFor(() => expect(attempt.child.session.prompt).toHaveBeenCalledTimes(2));
    expect(attempt.child.session.setModel).toHaveBeenCalledWith(fallback);
    expect(attempt.child.session.prompt.mock.calls[1]?.[0] as string).toMatch(
      /Start a fresh inspection/i,
    );
    const rejected = await submit(attempt.child, "Recovery without current evidence.");
    expect(rejected).toMatchObject({
      isError: true,
      terminate: true,
      details: { reason: "missing-target-evidence" },
    });
    attempt.child.finish("Recovery could not submit.");
    const failed = await attempt.pending;
    expect(resultsOf(failed)[0]).toMatchObject({
      status: "failed",
      failureCode: "missing-structured-output",
      failureReason: expect.stringMatching(/Target Evidence/i),
    });
    expect((resultsOf(failed)[0] as Record<string, unknown>).checkpoint).toBeUndefined();

    const retry = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      2,
    );
    const restored = JSON.stringify(retry.child.session.sessionManager.getEntries());
    expect(restored).toContain("FIRST CHANGE REVIEW");
    expect(restored).not.toContain("Recovery could not submit.");
    inspectTarget(retry.child, "tracked.txt", "revised\n");
    await submitSuccess(retry.child, "SECOND CHANGE REVIEW");
    const completed = await retry.pending;
    expect(resultsOf(completed)[0]).toMatchObject({
      status: "completed",
      verdict: "pass",
      conversationId,
      checkpoint: { parentCheckpointId: firstCheckpointId },
    });
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
  });
});
