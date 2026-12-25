import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundHarness, ControlledChild } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  reviewerInputsForChild,
  reviewHarness,
  reviewRead,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { fakeIssue } from "../helpers/github-issue.ts";
import { createReviewFollowUpHelpers, stateTask } from "../helpers/review-follow-up.ts";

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

const {
  inspectTarget,
  resultsOf,
  startReview,
  submit,
  submitSuccess,
  verificationBaseline,
  submitVerification,
} = createReviewFollowUpHelpers(sdk);

const outage = "503 Service Unavailable";

async function interrupt(child: ControlledChild, error = outage) {
  const { inputs } = reviewerInputsForChild(sdk, child);
  inspectTarget(child, join(inputs.cwd, "tracked.txt"), "PRIVATE READ RESULT");
  child.failProvider(error);
  await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
  child.failProvider(error);
}

function resume(result: Record<string, unknown> | undefined) {
  expect(result).toMatchObject({ status: "failed", resumeId: expect.any(String) });
  expect(result).not.toHaveProperty("verdict");
  return { tasks: [{ resume: { resumeId: result?.resumeId as string } }] };
}

// The controlled SDK does not populate live messages until its first assistant turn.
function restoreMessages(child: ControlledChild) {
  child.session.messages = child.session.sessionManager.buildSessionContext().messages;
  return JSON.stringify(child.session.messages);
}

describe("Interrupted Review Tasks", () => {
  it("restores delivered absolute-path evidence in a new workspace without a second read", async () => {
    harness = await reviewHarness(sdk, {}, { persistentParent: true });
    const first = await startReview(harness, { tasks: [stateTask()] }, 0);
    await interrupt(first.child);
    const failed = await first.pending;
    const result = resultsOf(failed)[0];
    const params = resume(result);
    expect(text(failed)).toContain(result?.resumeId as string);
    expect(failed.structuredContent).toMatchObject({
      results: [{ failureCode: "provider-error" }],
    });
    expect(JSON.stringify([failed.content, failed.structuredContent])).not.toContain(
      "PRIVATE READ RESULT",
    );
    await harness.reopenParent();
    Object.assign(harness.ctx, { model: { ...harness.ctx.model, id: "switched" } });
    const next = await startReview(harness, params, 1);
    expect(reviewerInputsForChild(sdk, next.child).inputs.cwd).not.toBe(
      reviewerInputsForChild(sdk, first.child).inputs.cwd,
    );
    expect(restoreMessages(next.child)).toContain("PRIVATE READ RESULT");
    await submitSuccess(next.child);
    expect(resultsOf(await next.pending)[0]).toMatchObject({
      taskId: "state",
      status: "completed",
      verdict: "pass",
      modelId: "test/switched",
    });
  });

  it("drops failed retries before recovery changes the thinking level but preserves evidence edits", async () => {
    harness = await reviewHarness(sdk);
    const { child, pending } = await startReview(harness, { tasks: [stateTask()] }, 0);
    inspectTarget(child, "tracked.txt", "PRIVATE READ RESULT");
    const manager = child.session.sessionManager;
    const assistant = manager
      .buildSessionContext()
      .messages.find((message) => message.role === "assistant");
    if (!assistant) throw new Error("Missing read request");
    const error = { ...assistant, content: [], stopReason: "error" as const, errorMessage: outage };
    const hidden = manager.appendMessage({
      ...assistant,
      content: [{ type: "text", text: "OMITTED" }],
      stopReason: "stop",
    });
    manager.appendContextEdit(hidden, null);
    manager.appendContextEdit(manager.appendMessage(error), null);
    manager.appendMessage(error);
    manager.appendThinkingLevelChange("low");
    child.failProvider(outage);
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
    child.failProvider(outage);
    const next = await startReview(harness, resume(resultsOf(await pending)[0]), 1);
    expect(restoreMessages(next.child)).toContain("PRIVATE READ RESULT");
    expect(restoreMessages(next.child)).not.toContain("OMITTED");
    expect(next.child.session.sessionManager.getEntries()).not.toContainEqual(
      expect.objectContaining({ message: expect.objectContaining({ stopReason: "error" }) }),
    );
    await submitSuccess(next.child);
    await next.pending;
  });

  it("does not turn a requested but undelivered read into evidence", async () => {
    harness = await reviewHarness(sdk);
    const first = await startReview(harness, { tasks: [stateTask()] }, 0);
    first.child.toolCalls(reviewRead("unanswered", "tracked.txt"));
    first.child.failProvider(outage);
    const result = resultsOf(await first.pending)[0];
    expect(result).toMatchObject({ status: "failed", resumeUnavailable: expect.any(String) });
    expect(result).not.toHaveProperty("resumeId");
  });

  it("does not offer a resume for exhausted quota even with delivered evidence", async () => {
    harness = await reviewHarness(sdk);
    const first = await startReview(harness, { tasks: [stateTask()] }, 0);
    await interrupt(first.child, '429 {"error":{"code":"insufficient_quota"}}');
    const result = resultsOf(await first.pending)[0];
    expect(result).toMatchObject({ status: "failed" });
    expect(result).not.toHaveProperty("resumeId");
    expect(result).not.toHaveProperty("interruption");
  });

  it.each(["tracked.txt", "rules.md"])(
    "rejects a changed snapshot before starting a reviewer: %s",
    async (path) => {
      harness = await reviewHarness(sdk);
      writeFileSync(join(harness.ctx.cwd, "rules.md"), "Inspect the value.\n");
      const task = { ...stateTask(), sources: [{ path: "rules.md" }] };
      const first = await startReview(harness, { tasks: [task] }, 0);
      await interrupt(first.child);
      const params = resume(resultsOf(await first.pending)[0]);
      writeFileSync(join(harness.ctx.cwd, path), "Changed after interruption.\n");
      await expect(harness.invoke("review_run", { mode: "foreground", ...params })).rejects.toThrow(
        /fresh|new review/i,
      );
      expect(harness.children).toHaveLength(1);
    },
  );

  it("refuses an interruption after switching to a branch without its saved result", async () => {
    harness = await reviewHarness(sdk);
    const branch = harness.manager.appendCustomEntry("before-review", {});
    const first = await startReview(harness, { tasks: [stateTask()] }, 0);
    await interrupt(first.child);
    const params = resume(resultsOf(await first.pending)[0]);
    harness.manager.branch(branch);
    await harness.pi.emit("session_tree", { type: "session_tree" }, harness.ctx);
    await expect(harness.invoke("review_run", { mode: "foreground", ...params })).rejects.toThrow(
      /fresh|new review/i,
    );
    expect(harness.children).toHaveLength(1);
  });

  it("keeps the completed predecessor on interruption and reconciles its open finding on resumed verification", async () => {
    harness = await reviewHarness(sdk);
    const { report } = await verificationBaseline(harness);
    const original = resultsOf(report)[0];
    if (!original) throw new Error("Missing verification baseline.");
    const conversationId = original.conversationId;
    const { checkpointId } = original.checkpoint as { checkpointId: string };
    writeFileSync(join(harness.ctx.cwd, "tracked.txt"), "replaced\n");
    git(harness.ctx.cwd, "commit", "-am", "C");
    const verify = { tasks: [{ verify: { conversationId } }] };
    const first = await startReview(harness, verify, 1);
    await interrupt(first.child);
    const failed = resultsOf(await first.pending)[0];
    expect(failed).not.toHaveProperty("checkpoint");
    const next = await startReview(harness, resume(failed), 2);
    expect(restoreMessages(next.child)).toContain("PRIVATE READ RESULT");
    await submitVerification(next.child, {});
    next.child.finish();
    const result = resultsOf(await next.pending)[0];
    expect(result).toMatchObject({
      conversationId,
      assessment: "verification",
      outcome: "verified",
      obligations: [],
      checkpoint: { parentCheckpointId: checkpointId },
    });
    expect(result).not.toHaveProperty("verdict");
  });

  it("blocks concurrent and stale handles, preserving the last successful follow-up after another outage", async () => {
    harness = await reviewHarness(sdk);
    const initial = await startReview(harness, { tasks: [stateTask()] }, 0);
    inspectTarget(initial.child);
    await submitSuccess(initial.child, "LAST GOOD REVIEW");
    const conversationId = resultsOf(await initial.pending)[0]?.conversationId;
    const followUp = { tasks: [{ continue: { conversationId } }] };
    const interrupted = await startReview(harness, followUp, 1);
    await interrupt(interrupted.child);
    const params = resume(resultsOf(await interrupted.pending)[0]);
    const next = await startReview(harness, params, 2);
    const concurrent = harness.invoke("review_run", { mode: "foreground", ...params });
    await expect(concurrent).rejects.toThrow(/active/i);
    await expect(concurrent).rejects.not.toThrow(/fresh review/i);
    await interrupt(next.child);
    const replacement = resume(resultsOf(await next.pending)[0]);
    await expect(harness.invoke("review_run", { mode: "foreground", ...params })).rejects.toThrow(
      /already|stale/i,
    );
    const retry = await startReview(harness, followUp, 3);
    const history = restoreMessages(retry.child);
    expect(history).toContain("LAST GOOD REVIEW");
    expect(history).not.toContain("PRIVATE READ RESULT");
    inspectTarget(retry.child);
    await submitSuccess(retry.child, "New round", [], []);
    expect(resultsOf(await retry.pending)[0]).toMatchObject({
      conversationId,
      status: "completed",
    });
    await expect(
      harness.invoke("review_run", { mode: "foreground", ...replacement }),
    ).rejects.toThrow(/stale/i);
  });

  it("rejects changed instruction selection even when the working tree is identical", async () => {
    harness = await reviewHarness(sdk);
    const cwd = harness.ctx.cwd;
    writeFileSync(join(cwd, "CLAUDE.md"), "Original instruction");
    const first = await startReview(harness, { tasks: [stateTask()] }, 0);
    await interrupt(first.child);
    const params = resume(resultsOf(await first.pending)[0]);
    const config = join(cwd, ".pi/supi/config.json");
    writeFileSync(
      config,
      JSON.stringify({
        ...JSON.parse(readFileSync(config, "utf8")),
        "code-intelligence": { instructionFileNames: ["RULES.md"] },
      }),
    );
    await expect(harness.invoke("review_run", { mode: "foreground", ...params })).rejects.toThrow(
      /criteria or instruction/i,
    );
    expect(harness.children).toHaveLength(1);
  });

  it("recovers evidence from a fallback inspection even when submission recovery hits a different failure", async () => {
    harness = await reviewHarness(sdk, { recoveryModel: "test/fallback" });
    writeFileSync(
      join(harness.ctx.cwd, ".pi/settings.json"),
      JSON.stringify({ enabledModels: ["test/fallback"] }),
    );
    if (!harness.ctx.model) throw new Error("Missing test model");
    const fallback = { ...harness.ctx.model, id: "fallback" };
    harness.ctx.modelRegistry.getAvailable = () => [fallback];
    const { pending, child } = await startReview(harness, { tasks: [stateTask()] }, 0);
    child.finish("No report");
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
    inspectTarget(child, "tracked.txt", "FALLBACK EVIDENCE");
    child.failProvider(outage);
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(3));
    child.failProvider("401 Unauthorized");
    const params = resume(resultsOf(await pending)[0]);
    const next = await startReview(harness, params, 1);
    const history = restoreMessages(next.child);
    expect(history).toContain("FALLBACK EVIDENCE");
    expect(history).not.toContain(child.session.prompt.mock.calls[2]?.[0]);
    await submitSuccess(next.child);
    expect(resultsOf(await next.pending)[0]).toMatchObject({ status: "completed" });
  });

  it("rejects a changed issue even on the same commit, but accepts a new fetch of the original criteria", async () => {
    harness = await reviewHarness(sdk);
    const issue = fakeIssue();
    issue.update("Check the original requirement.");
    const first = await startReview(
      harness,
      {
        target: { committed: {} },
        tasks: [{ ...stateTask(), sources: [{ githubIssue: "owner/repo#123" }] }],
      },
      0,
    );
    await interrupt(first.child);
    const params = resume(resultsOf(await first.pending)[0]);
    issue.update("Changed requirement");
    await expect(harness.invoke("review_run", { mode: "foreground", ...params })).rejects.toThrow(
      /criteria or instruction/i,
    );
    issue.update("Check the original requirement.");
    const next = await startReview(harness, params, 1);
    restoreMessages(next.child);
    await submitSuccess(next.child);
    expect(resultsOf(await next.pending)[0]).toMatchObject({ status: "completed" });
  });

  it("keeps the whole resumed round in the next follow-up, without carrying its evidence forward", async () => {
    harness = await reviewHarness(sdk);
    const initial = await startReview(harness, { tasks: [stateTask()] }, 0);
    inspectTarget(initial.child);
    await submitSuccess(initial.child);
    const conversationId = resultsOf(await initial.pending)[0]?.conversationId;
    const followUp = { tasks: [{ continue: { conversationId } }] };
    const interrupted = await startReview(harness, followUp, 1);
    await interrupt(interrupted.child);
    const next = await startReview(harness, resume(resultsOf(await interrupted.pending)[0]), 2);
    restoreMessages(next.child);
    await submitSuccess(next.child, "Finished resumed round", [], []);
    expect(resultsOf(await next.pending)[0]).toMatchObject({ conversationId, status: "completed" });
    const latest = await startReview(harness, followUp, 3);
    const history = restoreMessages(latest.child);
    expect(history).toContain("PRIVATE READ RESULT");
    expect(history).toContain("Finished resumed round");
    expect(await submit(latest.child, "Old evidence", [], [])).toMatchObject({
      isError: true,
      details: { reason: "missing-target-evidence" },
    });
    inspectTarget(latest.child);
    await submitSuccess(latest.child, "New evidence", [], []);
    expect(resultsOf(await latest.pending)[0]).toMatchObject({ status: "completed" });
  });

  it("does not advertise a background interruption superseded before collection", async () => {
    harness = await reviewHarness(sdk);
    const initial = await startReview(harness, { tasks: [stateTask()] }, 0);
    inspectTarget(initial.child);
    await submitSuccess(initial.child);
    const conversationId = resultsOf(await initial.pending)[0]?.conversationId;
    const followUp = { tasks: [{ continue: { conversationId } }] };
    const batch = await harness.invoke("review_run", { mode: "background", ...followUp });
    await waitForReviewers(harness, 1);
    const child = harness.children[1];
    if (!child) throw new Error("Missing background follow-up");
    await interrupt(child);
    const cwd = harness.ctx.cwd;
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    const newer = await startReview(harness, followUp, 2);
    inspectTarget(newer.child);
    await submitSuccess(newer.child, "Later review", [], []);
    expect(resultsOf(await newer.pending)[0]?.status).toBe("completed");
    const report = await harness.invoke("agent_result", {
      batchId: (batch.details as { batchId: string }).batchId,
      wait: true,
    });
    const result = resultsOf(report)[0];
    expect(result).toMatchObject({ status: "failed", resumeUnavailable: expect.any(String) });
    expect(result).not.toHaveProperty("resumeId");
    expect(text(report)).not.toContain("Resume with review_run");
  });

  it("rejects overrides and identifies malformed selectors rather than blaming a missing task mode", async () => {
    harness = await reviewHarness(sdk);
    const selector = { resume: { resumeId: "resume-unknown" } };
    await expect(harness.invoke("review_run", { tasks: [selector], target: {} })).rejects.toThrow(
      /alone/i,
    );
    await expect(
      harness.invoke("review_run", { tasks: [selector, { verify: {} }] }),
    ).rejects.toThrow(/verify/i);
    await expect(
      harness.invoke("review_run", { tasks: [{ resume: { id: "bad" } }] }),
    ).rejects.toThrow(/resumeId/i);
  });

  it("does not offer private inspection history in an untrusted project", async () => {
    harness = await reviewHarness(sdk);
    harness.ctx.isProjectTrusted = () => false;
    const first = await startReview(harness, { tasks: [stateTask()] }, 0);
    await interrupt(first.child);
    const failed = resultsOf(await first.pending)[0];
    expect(failed).toMatchObject({
      status: "failed",
      resumeUnavailable: expect.stringMatching(/trust/i),
    });
    expect(failed).not.toHaveProperty("interruption");
    expect(failed).not.toHaveProperty("resumeId");
  });

  it("collects an interruption once and resumes only the failed background sibling", async () => {
    harness = await reviewHarness(sdk);
    const started = await harness.invoke("review_run", {
      mode: "background",
      tasks: [stateTask("ok"), stateTask("lost")],
    });
    await waitForReviewers(harness, 2);
    const sibling = harness.child("ok");
    inspectTarget(sibling);
    await submitSuccess(sibling, "SIBLING REVIEW");
    await interrupt(harness.child("lost"));
    const collect = { batchId: (started.details as { batchId: string }).batchId, wait: true };
    const first = resultsOf(await harness.invoke("agent_result", collect));
    expect(first[0]).toMatchObject({ taskId: "ok", verdict: "pass" });
    const params = resume(first[1]);
    const repeated = resultsOf(await harness.invoke("agent_result", collect));
    expect(repeated[1]).not.toHaveProperty("interruption");
    expect(repeated[1]?.resumeId).toBe(first[1]?.resumeId);
    const next = await harness.invoke("review_run", { mode: "background", ...params });
    await waitForReviewers(harness, 1);
    expect(harness.children).toHaveLength(3);
    const child = harness.children[2];
    if (!child) throw new Error("Missing resumed reviewer.");
    const history = restoreMessages(child);
    expect(history).toContain("PRIVATE READ RESULT");
    expect(history).not.toContain("SIBLING REVIEW");
    await submitSuccess(child);
    const report = await harness.invoke("agent_result", {
      batchId: (next.details as { batchId: string }).batchId,
      wait: true,
    });
    expect(resultsOf(report)).toMatchObject([{ taskId: "lost", verdict: "pass" }]);
    const used = resultsOf(await harness.invoke("agent_result", collect))[1];
    expect(used).not.toHaveProperty("resumeId");
    expect(used).toMatchObject({ resumeUnavailable: expect.any(String) });
  });
});
