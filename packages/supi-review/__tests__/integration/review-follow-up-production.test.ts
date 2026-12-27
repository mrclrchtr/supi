import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import { finding, reviewHarness, text, waitForReviewers } from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { createReviewFollowUpHelpers, stateTask } from "../helpers/review-follow-up.ts";
import { pilotRecords } from "../helpers/review-pilot.ts";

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

const { inspectTarget, resultsOf, startReview, submitSuccess } = createReviewFollowUpHelpers(sdk);

describe("Review Follow-ups through default production tooling", () => {
  it("rejects an unavailable profile model before starting any sibling", async () => {
    harness = await reviewHarness(sdk, { profileModels: { states: "test/missing" } });
    harness.ctx.modelRegistry.getAvailable = () => [];
    await expect(
      harness.invoke("review_run", {
        mode: "background",
        target: {},
        tasks: [stateTask("fresh"), { id: "profiled", mode: "change", profile: "states" }],
      }),
    ).rejects.toThrow(/test\/missing.*unavailable/);
    expect(harness.children).toHaveLength(0);
  });

  it("rejects an invalid selected profile level before starting any sibling", async () => {
    harness = await reviewHarness(sdk, { profileModels: { states: { thinkingLevel: "unknown" } } });
    await expect(
      harness.invoke("review_run", {
        mode: "background",
        target: {},
        tasks: [stateTask("fresh"), { id: "profiled", mode: "change", profile: "states" }],
      }),
    ).rejects.toThrow(/thinking level.*unknown.*profileModels\.states\.thinkingLevel/i);
    expect(harness.children).toHaveLength(0);
  });

  it("reports one starting model when current and a profile name the same model", async () => {
    harness = await reviewHarness(sdk, {
      agentModel: "current",
      profileModels: { states: "test/model" },
      pilotEnabled: true,
    });
    const current = harness;
    if (!current.ctx.model) throw new Error("Missing test model");
    const model = current.ctx.model;
    current.ctx.modelRegistry.getAvailable = () => [model];
    writeFileSync(
      join(current.ctx.cwd, ".pi/settings.json"),
      JSON.stringify({ enabledModels: ["test/model"] }),
    );
    const pending = current.invoke("review_run", {
      mode: "foreground",
      target: {},
      tasks: [stateTask("inline"), { id: "profiled", mode: "change", profile: "states" }],
    });
    await waitForReviewers(current, 2, pending);
    for (const child of current.children) {
      inspectTarget(child);
      await submitSuccess(child);
    }
    expect(resultsOf(await pending)).toMatchObject([
      { modelId: "test/model" },
      { modelId: "test/model" },
    ]);
    const start = pilotRecords(current.manager.getBranch()).at(-2);
    expect(start).toMatchObject({ kind: "review-start", reviewer: { modelId: "test/model" } });
    expect(start?.tasks).not.toContainEqual(
      expect.objectContaining({ startingModelId: expect.any(String) }),
    );
  });

  it("keeps independent thinking levels when profiles and inline tasks share the agent model", async () => {
    harness = await reviewHarness(sdk, {
      agentModel: "test/other",
      profileModels: { states: { thinkingLevel: "low" }, standards: "test/other" },
      reviewerThinkingLevel: "high",
      pilotEnabled: true,
    });
    const current = harness;
    if (!current.ctx.model) throw new Error("Missing test model");
    const other = { ...current.ctx.model, id: "other", reasoning: true };
    current.ctx.modelRegistry.getAvailable = () => [other];
    writeFileSync(
      join(current.ctx.cwd, ".pi/settings.json"),
      JSON.stringify({ enabledModels: ["test/other"] }),
    );
    const pending = current.invoke("review_run", {
      mode: "foreground",
      target: {},
      tasks: [
        { id: "profiled", mode: "change", profile: "states" },
        { id: "legacy", mode: "change", profile: "standards" },
        stateTask("inline"),
      ],
    });
    await waitForReviewers(current, 3, pending);
    for (const child of current.children) {
      inspectTarget(child);
      await submitSuccess(child);
    }
    expect(resultsOf(await pending)).toMatchObject([
      { taskId: "profiled", modelId: "test/other", effectiveThinkingLevel: "low" },
      { taskId: "legacy", modelId: "test/other", effectiveThinkingLevel: "high" },
      { taskId: "inline", modelId: "test/other", effectiveThinkingLevel: "high" },
    ]);
    const records = pilotRecords(current.manager.getBranch());
    expect(records.at(-2)).toMatchObject({ reviewer: { requestedThinkingLevel: "low" } });
    expect(records.at(-1)).toMatchObject({
      reviewer: { effectiveThinkingLevel: "low" },
      tasks: [
        { requestedThinkingLevel: "low" },
        { requestedThinkingLevel: "high" },
        { requestedThinkingLevel: "high" },
      ],
    });
  });

  it("routes a restored profile independently of a fresh sibling and records both models", async () => {
    harness = await reviewHarness(sdk, {
      agentModel: "test/other",
      profileModels: {
        states: { model: "current", thinkingLevel: "medium" },
        standards: "test/missing",
      },
      reviewerThinkingLevel: "high",
      pilotEnabled: true,
    });
    const current = harness;
    if (!current.ctx.model) throw new Error("Missing test model");
    const other = { ...current.ctx.model, id: "other", reasoning: true };
    current.ctx.modelRegistry.getAvailable = () => [other];
    const first = await startReview(
      current,
      { target: {}, tasks: [{ id: "profiled", mode: "change", profile: "states" }] },
      0,
    );
    inspectTarget(first.child);
    await submitSuccess(first.child);
    const original = resultsOf(await first.pending)[0];
    expect(original).toMatchObject({ status: "completed", modelId: "test/model" });

    writeFileSync(
      join(current.ctx.cwd, ".pi/settings.json"),
      JSON.stringify({ enabledModels: ["test/other"] }),
    );
    const pending = current.invoke("review_run", {
      mode: "foreground",
      target: {},
      tasks: [stateTask("fresh"), { continue: { conversationId: original?.conversationId } }],
    });
    await waitForReviewers(current, 2, pending);
    for (const child of current.children.slice(1)) {
      inspectTarget(child);
      await submitSuccess(child);
    }
    const expected = [
      { taskId: "fresh", modelId: "test/other", effectiveThinkingLevel: "high" },
      { taskId: "profiled", modelId: "test/model", effectiveThinkingLevel: "off" },
    ];
    expect(resultsOf(await pending)).toMatchObject(expected);
    const records = pilotRecords(current.manager.getBranch());
    const startingModels = [
      { taskId: "fresh", startingModelId: "test/other" },
      { taskId: "profiled", startingModelId: "test/model" },
    ];
    expect(records.at(-2)).toMatchObject({ kind: "review-start", tasks: startingModels });
    expect(records.at(-1)).toMatchObject({ kind: "review-completion", tasks: startingModels });
    expect(records.at(-1)).toMatchObject({
      tasks: [
        { ...expected[0], requestedThinkingLevel: "high" },
        { ...expected[1], requestedThinkingLevel: "medium" },
      ],
    });
  });

  it("runs a mixed follow-up through the default review_run tool and exposes task references", async () => {
    harness = await reviewHarness(sdk, {});
    const current = harness;
    const cwd = current.ctx.cwd;
    const ready = await startReview(
      current,
      { target: {}, tasks: [{ ...stateTask("alpha"), instructions: "Review alpha carefully." }] },
      0,
    );
    inspectTarget(ready.child, "tracked.txt", "PRIVATE READ RESULT\n");
    await submitSuccess(ready.child, "ALPHA FIRST", [finding]);
    const first = await ready.pending;
    const conversationId = resultsOf(first)[0]?.conversationId as string;
    expect(conversationId).toMatch(/^review-/);

    const startIndex = current.children.length;
    await expect(
      current.invoke("review_run", { mode: "foreground", tasks: [{ verify: { conversationId } }] }),
    ).rejects.toThrow(/only to change-mode/);
    expect(current.children).toHaveLength(startIndex);
    const pending = current.invoke("review_run", {
      mode: "foreground",
      target: {},
      tasks: [
        { continue: { conversationId } },
        { ...stateTask("fresh"), instructions: "Review fresh carefully." },
      ],
    });
    await waitForReviewers(current, 2, pending);
    const children = current.children.slice(startIndex);
    const continued = children.find((child) =>
      JSON.stringify(child.session.sessionManager.getEntries()).includes("ALPHA FIRST"),
    );
    const fresh = children.find((child) => child !== continued);
    if (!continued || !fresh) throw new Error("Missing mixed Reviewer children.");
    expect(JSON.stringify(fresh.session.sessionManager.getEntries())).not.toContain("ALPHA FIRST");
    inspectTarget(continued, "tracked.txt", "PRIVATE READ RESULT\n");
    await submitSuccess(
      continued,
      "ALPHA SECOND",
      [],
      [{ reference: "F1", disposition: "resolved", explanation: "Verified the alpha fix." }],
    );
    inspectTarget(fresh, "tracked.txt", "frozen\n");
    await submitSuccess(fresh, "FRESH REVIEW");

    const mixed = await pending;
    const results = resultsOf(mixed);
    expect(results[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: expect.any(String) },
    });
    const freshConversation = results[1]?.conversationId as string;
    expect(freshConversation).toMatch(/^review-/);
    expect(freshConversation).not.toBe(conversationId);
    const report = text(mixed as { content: { type: string; text?: string }[] });
    expect(report).toContain(`## alpha`);
    expect(report).toContain(`Conversation: ${conversationId}`);
    expect(report).toContain(`## fresh`);
    expect(report).toContain(`Conversation: ${freshConversation}`);
    expect(JSON.stringify(mixed.content)).not.toContain("ALPHA FIRST");
    expect(JSON.stringify([mixed.content, mixed.structuredContent])).not.toContain(
      "PRIVATE READ RESULT",
    );
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("keeps preserved sharedContext in a mixed call without sharing reviewer history", async () => {
    harness = await reviewHarness(sdk, {});
    const current = harness;
    const sharedContext =
      "Binding constraint: keep the exported API stable. Tests passed at HEAD 1111111.";
    const ready = await startReview(
      current,
      {
        target: {},
        sharedContext,
        tasks: [{ ...stateTask("alpha"), instructions: "Review alpha carefully." }],
      },
      0,
    );
    inspectTarget(ready.child, "tracked.txt", "frozen\n");
    await submitSuccess(ready.child, "ALPHA FIRST");
    const first = await ready.pending;
    const conversationId = resultsOf(first)[0]?.conversationId as string;

    const startIndex = current.children.length;
    const pending = current.invoke("review_run", {
      mode: "foreground",
      target: {},
      tasks: [
        { continue: { conversationId } },
        { ...stateTask("fresh"), instructions: "Review fresh carefully." },
      ],
    });
    await waitForReviewers(current, 2, pending);
    const children = current.children.slice(startIndex);
    const continued = children.find((child) =>
      JSON.stringify(child.session.sessionManager.getEntries()).includes("ALPHA FIRST"),
    );
    const fresh = children.find((child) => child !== continued);
    if (!continued || !fresh) throw new Error("Missing mixed Reviewer children.");
    for (const child of [continued, fresh]) {
      const packet = String(child.session.prompt.mock.calls[0]?.[0] ?? "");
      expect(packet).toContain("Binding constraint: keep the exported API stable.");
      expect(packet).toContain("Tests passed at HEAD 1111111.");
    }
    expect(JSON.stringify(fresh.session.sessionManager.getEntries())).not.toContain("ALPHA FIRST");
    inspectTarget(continued, "tracked.txt", "frozen\n");
    await submitSuccess(continued, "ALPHA SECOND", [], []);
    inspectTarget(fresh, "tracked.txt", "frozen\n");
    await submitSuccess(fresh, "FRESH REVIEW");
    await pending;
  });

  it("verifies the combined workflow from background collection through mixed continuation", async () => {
    harness = await reviewHarness(sdk, {});
    const current = harness;
    const cwd = current.ctx.cwd;
    writeFileSync(join(cwd, "rules.md"), "# Rules\nOLD RULE\n");
    git(cwd, "add", "rules.md");
    git(cwd, "commit", "-m", "criteria");
    const originalBase = git(cwd, "rev-parse", "HEAD");
    git(cwd, "branch", "-f", "review-base", originalBase);

    const started = await current.invoke("review_run", {
      mode: "background",
      target: { workingTree: { from: "review-base" } },
      tasks: [
        {
          id: "alpha",
          mode: "change",
          instructions: "Review alpha carefully.",
          sources: [{ path: "rules.md" }],
        },
        { ...stateTask("beta"), instructions: "Review beta carefully." },
      ],
    });
    const batchId = (started.details as { batchId: string }).batchId;
    await waitForReviewers(current, 2);
    const alphaChild = current.children.find((child) =>
      (child.session.prompt.mock.calls[0]?.[0] as string | undefined)?.includes(
        "Review alpha carefully.",
      ),
    );
    const betaChild = current.children.find((child) =>
      (child.session.prompt.mock.calls[0]?.[0] as string | undefined)?.includes(
        "Review beta carefully.",
      ),
    );
    if (!alphaChild || !betaChild) throw new Error("Missing initial background Reviewers.");
    inspectTarget(alphaChild, "tracked.txt", "frozen\n");
    await submitSuccess(alphaChild, "ALPHA FIRST", [finding]);
    inspectTarget(betaChild, "tracked.txt", "frozen\n");
    await submitSuccess(betaChild, "BETA FIRST");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    const collected = await current.invoke("agent_result", { batchId, wait: true });
    const collectedResults = resultsOf(collected);
    const alphaConversation = collectedResults[0]?.conversationId as string;
    const betaConversation = collectedResults[1]?.conversationId as string;
    const alphaCheckpoint = collectedResults[0]?.checkpoint as { checkpointId: string };
    expect(collectedResults[0]).toMatchObject({
      status: "completed",
      verdict: "issues",
      conversationId: alphaConversation,
      checkpoint: { parentCheckpointId: null },
    });
    expect(betaConversation).not.toBe(alphaConversation);

    writeFileSync(join(cwd, "tracked.txt"), "revised\n");
    writeFileSync(join(cwd, "rules.md"), "# Rules\nNEW RULE\n");
    git(cwd, "add", "tracked.txt", "rules.md");
    git(cwd, "commit", "-m", "revised");

    const startIndex = current.children.length;
    const mixedStarted = await current.invoke("review_run", {
      mode: "background",
      target: {},
      tasks: [
        { continue: { conversationId: alphaConversation } },
        {
          ...stateTask("fresh"),
          instructions: "Review fresh carefully.",
          sources: [{ path: "rules.md" }],
        },
      ],
    });
    await waitForReviewers(current, 2);
    expect(current.children).toHaveLength(startIndex + 2);
    const mixedBatchId = (mixedStarted.details as { batchId: string }).batchId;
    const mixedChildren = current.children.slice(startIndex);
    const continued = mixedChildren.find((child) =>
      JSON.stringify(child.session.sessionManager.getEntries()).includes("ALPHA FIRST"),
    );
    const fresh = mixedChildren.find((child) => child !== continued);
    if (!continued || !fresh) throw new Error("Missing mixed background Reviewers.");
    const continuedPrompt = String(continued.session.prompt.mock.calls[0]?.[0] ?? "");
    const freshPrompt = String(fresh.session.prompt.mock.calls[0]?.[0] ?? "");
    expect(continuedPrompt).toContain("NEW RULE");
    expect(continuedPrompt).not.toContain("OLD RULE");
    expect(continuedPrompt).toContain("F1");
    expect(continuedPrompt).toContain("Frozen value is wrong");
    expect(freshPrompt).toContain("NEW RULE");
    expect(freshPrompt).not.toContain("OLD RULE");
    expect(freshPrompt).not.toContain("Frozen value is wrong");
    expect(JSON.stringify(fresh.session.sessionManager.getEntries())).not.toContain("ALPHA FIRST");

    inspectTarget(continued, "tracked.txt", "revised\n");
    await submitSuccess(
      continued,
      "ALPHA SECOND",
      [],
      [{ reference: "F1", disposition: "resolved", explanation: "Verified the revised value." }],
    );
    inspectTarget(fresh, "tracked.txt", "revised\n");
    await submitSuccess(fresh, "FRESH REVIEW");
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));

    const mixedCollected = await current.invoke("agent_result", {
      batchId: mixedBatchId,
      wait: true,
    });
    const mixedResults = resultsOf(mixedCollected);
    expect(mixedResults[0]).toMatchObject({
      status: "completed",
      verdict: "pass",
      conversationId: alphaConversation,
      criteriaChanges: [expect.objectContaining({ path: "rules.md", status: "changed" })],
      checkpoint: { parentCheckpointId: alphaCheckpoint.checkpointId },
    });
    expect(mixedResults[1]).toMatchObject({
      status: "completed",
      verdict: "pass",
      checkpoint: { parentCheckpointId: null },
    });
    expect(mixedResults[1]?.conversationId).not.toBe(alphaConversation);
    const report = text(mixedCollected as { content: { type: string; text?: string }[] });
    expect(report).toContain(`Conversation: ${alphaConversation}`);
    expect(report).toContain(`Conversation: ${String(mixedResults[1]?.conversationId)}`);
    expect(report).toContain('Review Criteria source "rules.md" changed');
    expect(JSON.stringify(mixedCollected.content)).not.toContain("ALPHA FIRST");
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });
});
