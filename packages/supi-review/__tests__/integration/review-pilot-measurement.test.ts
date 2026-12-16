import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { useRepositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { git } from "../helpers/git.ts";

const mocks = vi.hoisted(() => ({ runReviewer: vi.fn() }));
vi.mock("../../src/tool/review_run/runner.ts", () => ({ runReviewer: mocks.runReviewer }));

import { REVIEW_PILOT_ENTRY_TYPE, type ReviewPilotRecord } from "../../src/pilot/records.ts";
import { createReviewPilotSession } from "../../src/pilot/session.ts";
import { runReview } from "../../src/tool/review_run/workflow.ts";
import type { ReviewModelSelection } from "../../src/types.ts";

vi.setConfig({ testTimeout: 20_000 });

const initializeRepository = useRepositoryTemplate((cwd) => {
  git(cwd, "init");
  git(cwd, "config", "user.email", "test@example.com");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "core.hooksPath", "/dev/null");
  writeFileSync(join(cwd, "tracked.txt"), "base\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
});

const reviewerModel: ReviewModelSelection = {
  canonicalId: "test/reviewer",
  provider: "test",
  id: "reviewer",
  model: {
    id: "reviewer",
    name: "Reviewer",
    provider: "test",
    api: "openai-completions",
    baseUrl: "https://unused.example",
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 100_000,
    maxTokens: 4_000,
  } satisfies Model<"openai-completions">,
  label: "Reviewer",
  description: "test/reviewer",
  isCurrent: false,
};

function completedRunResult(
  taskId: string,
  options: {
    findings?: Array<Record<string, unknown>>;
    criteriaCoverage?: { status: "complete" } | { status: "incomplete"; reason: string };
  } = {},
) {
  return {
    kind: "success",
    modelId: reviewerModel.canonicalId,
    requestedThinkingLevel: "max",
    effectiveThinkingLevel: "high",
    reviewerExtensionSetStatus: "active",
    value: {
      summary: `Reviewed ${taskId}.`,
      findings: options.findings ?? [],
      criteriaCoverage: options.criteriaCoverage ?? { status: "complete" },
    },
  };
}

function pilotRecords(entries: readonly unknown[]): ReviewPilotRecord[] {
  return entries.flatMap((entry) => {
    const candidate = entry as { type?: unknown; customType?: unknown; data?: unknown };
    return candidate.type === "custom" && candidate.customType === REVIEW_PILOT_ENTRY_TYPE
      ? [candidate.data as ReviewPilotRecord]
      : [];
  });
}

function flushTasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function bindPilotSession(current: () => SessionManager) {
  const appendEntry = vi.fn((customType: string, data: unknown) => {
    current().appendCustomEntry(customType, data);
  });
  const session = createReviewPilotSession({ appendEntry }, () => ({ sessionManager: current() }));
  return { session, appendEntry };
}

function resolveWithCompleted(): void {
  mocks.runReviewer.mockImplementation(async (invocation: { task: { id: string } }) =>
    completedRunResult(invocation.task.id),
  );
}

describe("foreground Review pilot measurement", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "supi-review-pilot-"));
    initializeRepository(cwd);
    writeFileSync(join(cwd, "tracked.txt"), "frozen\n");
    mocks.runReviewer.mockReset();
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it("persists one versioned start and completion observation with identity and metadata", async () => {
    const manager = SessionManager.inMemory(cwd);
    const appendEntry = vi.fn((customType: string, data: unknown) => {
      manager.appendCustomEntry(customType, data);
    });
    const session = createReviewPilotSession({ appendEntry }, () => ({ sessionManager: manager }));
    let clock = 10_000;
    const pending = new Map<string, (result: unknown) => void>();
    mocks.runReviewer.mockImplementation(
      (invocation: { task: { id: string } }) =>
        new Promise((resolve) => {
          pending.set(invocation.task.id, resolve);
        }),
    );

    const outcomePromise = runReview({
      cwd,
      target: {},
      review: {
        tasks: [
          { id: "alpha", mode: "change", profile: "standards" },
          { id: "beta", mode: "state", instructions: "Review the frozen state." },
        ],
      },
      reviewerModel,
      reviewerThinkingLevel: "max",
      pilot: { session, now: () => clock },
    });
    await vi.waitFor(() => expect(pending.size).toBe(2));
    clock = 30_000;
    pending.get("alpha")?.({
      ...completedRunResult("alpha", {
        findings: [
          {
            title: "Frozen value is wrong",
            description: "tracked.txt should not say frozen.",
            blocksAcceptance: true,
            impact: "high",
            effort: "medium",
            confidence: 0.8,
            location: { path: "tracked.txt", startLine: 1, endLine: 1 },
          },
          {
            title: "Naming is unclear",
            description: "Use a clearer name.",
            blocksAcceptance: false,
            impact: "low",
            effort: "small",
            confidence: 0.4,
          },
        ],
      }),
    });
    await flushTasks();
    clock = 45_000;
    pending.get("beta")?.(completedRunResult("beta"));
    const outcome = await outcomePromise;
    if (outcome.kind !== "completed") throw new Error(outcome.reason);

    const records = pilotRecords(manager.getBranch());
    expect(records).toHaveLength(2);
    const [start, completion] = records;
    expect(start).toMatchObject({
      version: 1,
      kind: "review-start",
      executionId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
      startedAt: new Date(10_000).toISOString(),
      delivery: "foreground",
      reviewer: { modelId: "test/reviewer", requestedThinkingLevel: "max" },
      tasks: [
        { taskId: "alpha", mode: "change", profile: "standards" },
        { taskId: "beta", mode: "state", profile: null },
      ],
    });
    expect(start?.kind).toBe("review-start");
    if (start?.kind !== "review-start") return;
    expect(start.projectKey).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(start)).not.toContain(cwd);
    expect(JSON.stringify(start)).not.toContain("Review the frozen state.");

    expect(completion).toMatchObject({
      version: 1,
      kind: "review-completion",
      executionId: start.executionId,
      startedAt: new Date(10_000).toISOString(),
      settledAt: new Date(45_000).toISOString(),
      durationMs: 35_000,
      delivery: "foreground",
      projectKey: start.projectKey,
      status: "completed",
      changeSize: { files: 1, additions: 1, deletions: 1 },
      reviewer: {
        modelId: "test/reviewer",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "high",
      },
      tasks: [
        {
          taskId: "alpha",
          mode: "change",
          profile: "standards",
          status: "completed",
          durationMs: 20_000,
          modelId: "test/reviewer",
          requestedThinkingLevel: "max",
          effectiveThinkingLevel: "high",
          verdict: "issues",
          criteriaCoverage: "complete",
          findingCounts: {
            total: 2,
            blocking: 1,
            nonBlocking: 1,
            byImpact: { low: 1, medium: 0, high: 1 },
          },
          findings: [
            {
              position: 0,
              blocksAcceptance: true,
              impact: "high",
              effort: "medium",
              confidence: 0.8,
            },
            {
              position: 1,
              blocksAcceptance: false,
              impact: "low",
              effort: "small",
              confidence: 0.4,
            },
          ],
        },
        {
          taskId: "beta",
          mode: "state",
          profile: null,
          status: "completed",
          durationMs: 35_000,
          modelId: "test/reviewer",
          requestedThinkingLevel: "max",
          effectiveThinkingLevel: "high",
          verdict: "pass",
          criteriaCoverage: "complete",
          findingCounts: {
            total: 0,
            blocking: 0,
            nonBlocking: 0,
            byImpact: { low: 0, medium: 0, high: 0 },
          },
          findings: [],
        },
      ],
    });
    expect(completion?.kind).toBe("review-completion");
    if (completion?.kind !== "review-completion") return;
    // Whole-Review duration is wall time, not the sum of the parallel task durations.
    expect(completion.tasks[0]?.durationMs).toBe(20_000);
    expect(completion.tasks[1]?.durationMs).toBe(35_000);
    expect(completion.durationMs).toBeLessThan(20_000 + 35_000);
    expect(JSON.stringify(completion)).not.toMatch(
      /Frozen value is wrong|Naming is unclear|tracked\.txt|Reviewed alpha|Review the frozen state\./,
    );
    expect(manager.buildSessionContext().messages).toEqual([]);
    expect(outcome.details.results[0]).toMatchObject({
      taskId: "alpha",
      findings: [
        expect.objectContaining({ title: "Frozen value is wrong" }),
        expect.objectContaining({ title: "Naming is unclear" }),
      ],
    });
  });

  it("gives identical reruns distinct execution identities without adding records on reads", async () => {
    resolveWithCompleted();
    const manager = SessionManager.inMemory(cwd);
    const { session, appendEntry } = bindPilotSession(() => manager);
    const reviewOnce = () =>
      runReview({
        cwd,
        target: {},
        review: { tasks: [{ id: "alpha", mode: "state", instructions: "Inspect the state." }] },
        reviewerModel,
        reviewerThinkingLevel: "max",
        pilot: { session, now: () => 1_000 },
      });

    expect((await reviewOnce()).kind).toBe("completed");
    expect((await reviewOnce()).kind).toBe("completed");

    const records = pilotRecords(manager.getBranch());
    expect(records).toHaveLength(4);
    const starts = records.filter((record) => record.kind === "review-start");
    const completions = records.filter((record) => record.kind === "review-completion");
    expect(starts).toHaveLength(2);
    expect(completions).toHaveLength(2);
    expect(starts[0]?.executionId).not.toBe(starts[1]?.executionId);
    for (const start of starts) {
      expect(completions.filter((record) => record.executionId === start.executionId)).toHaveLength(
        1,
      );
    }
    for (const completion of completions) {
      expect(completion).not.toHaveProperty("changeSize");
    }
    expect(appendEntry).toHaveBeenCalledTimes(4);
    const before = manager.getEntries().length;
    manager.getBranch();
    manager.getEntries();
    manager.getBranch();
    expect(manager.getEntries().length).toBe(before);
  });

  it("records a failed completion without fabricating tasks when preparation fails", async () => {
    const manager = SessionManager.inMemory(cwd);
    const { session } = bindPilotSession(() => manager);
    const outcome = await runReview({
      cwd,
      target: { committed: { from: "missing", to: "HEAD" } },
      review: { tasks: [{ id: "alpha", mode: "change", profile: "standards" }] },
      reviewerModel,
      reviewerThinkingLevel: "max",
      pilot: { session, now: () => 1_000 },
    });

    expect(outcome).toMatchObject({
      kind: "no-target",
      reason: expect.stringContaining("does not resolve"),
    });
    expect(mocks.runReviewer).not.toHaveBeenCalled();
    const records = pilotRecords(manager.getBranch());
    expect(records).toHaveLength(2);
    const [start, completion] = records;
    expect(start?.kind).toBe("review-start");
    if (completion?.kind !== "review-completion") throw new Error("Missing completion");
    expect(completion).toMatchObject({
      executionId: start?.executionId,
      startedAt: new Date(1_000).toISOString(),
      settledAt: new Date(1_000).toISOString(),
      durationMs: 0,
      status: "failed",
      reviewer: { modelId: "test/reviewer", requestedThinkingLevel: "max" },
      tasks: [],
    });
    expect(completion.changeSize).toBeUndefined();
    expect(JSON.stringify(completion)).not.toMatch(
      /verdict|findingCounts|criteriaCoverage|effectiveThinkingLevel|does not resolve/,
    );
  });

  it("records mixed terminal outcomes without fabricating verdicts or copying diagnostics", async () => {
    const manager = SessionManager.inMemory(cwd);
    const { session } = bindPilotSession(() => manager);
    let clock = 10_000;
    const pending = new Map<string, (result: unknown) => void>();
    mocks.runReviewer.mockImplementation(
      (invocation: { task: { id: string } }) =>
        new Promise((resolve) => {
          pending.set(invocation.task.id, resolve);
        }),
    );
    const outcomePromise = runReview({
      cwd,
      target: {},
      review: {
        tasks: [
          { id: "done", mode: "change", profile: "standards" },
          { id: "fail", mode: "state", instructions: "Review the state." },
          { id: "stop", mode: "state", instructions: "Review the state." },
          { id: "slow", mode: "state", instructions: "Review the state." },
        ],
      },
      reviewerModel,
      reviewerThinkingLevel: "max",
      pilot: { session, now: () => clock },
    });
    await vi.waitFor(() => expect(pending.size).toBe(4));
    clock = 20_000;
    pending.get("done")?.(
      completedRunResult("done", {
        findings: [
          {
            title: "Advisory detail",
            description: "Could be clearer.",
            blocksAcceptance: false,
            impact: "low",
            effort: "small",
            confidence: 0.5,
          },
        ],
        criteriaCoverage: { status: "incomplete", reason: "Missing criteria detail." },
      }),
    );
    pending.get("fail")?.({
      kind: "failed",
      failureCode: "missing-structured-output",
      diagnostics: { lifecycleTrace: { entries: [], droppedCount: 0 }, turns: 1, toolUses: 2 },
      modelId: "other/recovery",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "medium",
      reviewerExtensionSetStatus: "unobserved",
      submissionRecovery: {
        status: "exhausted",
        attempts: [
          { modelId: "test/reviewer", outcome: "no-terminal-output" },
          { modelId: "other/recovery", outcome: "model-switch-failed" },
        ],
        declineReason: "Do not copy this decline text.",
      },
    });
    pending.get("stop")?.({
      kind: "canceled",
      diagnostics: { lifecycleTrace: { entries: [], droppedCount: 0 }, turns: 0, toolUses: 0 },
      modelId: "test/reviewer",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "high",
      reviewerExtensionSetStatus: "unobserved",
    });
    pending.get("slow")?.({
      kind: "timeout",
      timeoutMs: 5_000,
      diagnostics: { lifecycleTrace: { entries: [], droppedCount: 0 }, turns: 1, toolUses: 0 },
      modelId: "test/reviewer",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "high",
      reviewerExtensionSetStatus: "unobserved",
    });
    const outcome = await outcomePromise;
    if (outcome.kind !== "completed") throw new Error(outcome.reason);

    const completion = pilotRecords(manager.getBranch()).find(
      (record) => record.kind === "review-completion",
    );
    if (completion?.kind !== "review-completion") throw new Error("Missing completion");
    expect(completion.status).toBe("completed");
    expect(completion.durationMs).toBe(10_000);
    expect(completion.tasks).toMatchObject([
      {
        taskId: "done",
        status: "completed",
        durationMs: 10_000,
        verdict: "incomplete",
        criteriaCoverage: "incomplete",
        findingCounts: {
          total: 1,
          blocking: 0,
          nonBlocking: 1,
          byImpact: { low: 1, medium: 0, high: 0 },
        },
        findings: [
          {
            position: 0,
            blocksAcceptance: false,
            impact: "low",
            effort: "small",
            confidence: 0.5,
          },
        ],
      },
      {
        taskId: "fail",
        status: "failed",
        durationMs: 10_000,
        failureCode: "missing-structured-output",
        modelId: "other/recovery",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "medium",
        recovery: {
          status: "exhausted",
          attempts: [
            { modelId: "test/reviewer", outcome: "no-terminal-output" },
            { modelId: "other/recovery", outcome: "model-switch-failed" },
          ],
        },
      },
      { taskId: "stop", status: "canceled", durationMs: 10_000 },
      { taskId: "slow", status: "timeout", durationMs: 10_000 },
    ]);
    for (const task of completion.tasks.slice(1)) {
      expect(task).not.toHaveProperty("verdict");
      expect(task).not.toHaveProperty("criteriaCoverage");
      expect(task).not.toHaveProperty("findingCounts");
      expect(task).not.toHaveProperty("findings");
    }
    expect(JSON.stringify(completion)).not.toMatch(
      /Do not copy this decline text|Missing criteria detail|Review the state\.|Advisory detail/,
    );
  });

  it("leaves the start as a visible gap when the owning branch changed before settlement", async () => {
    const manager = SessionManager.inMemory(cwd);
    const { session } = bindPilotSession(() => manager);
    const firstEntryId = manager.appendMessage({ role: "user", content: "Start", timestamp: 1 });
    const pending = new Map<string, (result: unknown) => void>();
    mocks.runReviewer.mockImplementation(
      (invocation: { task: { id: string } }) =>
        new Promise((resolve) => {
          pending.set(invocation.task.id, resolve);
        }),
    );
    const outcomePromise = runReview({
      cwd,
      target: {},
      review: { tasks: [{ id: "alpha", mode: "change", profile: "standards" }] },
      reviewerModel,
      reviewerThinkingLevel: "max",
      pilot: { session, now: () => 1_000 },
    });
    await vi.waitFor(() => expect(pending.size).toBe(1));
    expect(pilotRecords(manager.getBranch()).map((record) => record.kind)).toEqual([
      "review-start",
    ]);
    manager.branch(firstEntryId);
    pending.get("alpha")?.(completedRunResult("alpha"));
    const outcome = await outcomePromise;

    expect(outcome.kind).toBe("completed");
    expect(pilotRecords(manager.getBranch())).toEqual([]);
    expect(pilotRecords(manager.getEntries()).map((record) => record.kind)).toEqual([
      "review-start",
    ]);
  });

  it("never redirects the completion to a replacement session", async () => {
    const managerA = SessionManager.inMemory(cwd);
    let current = managerA;
    const appendEntry = vi.fn((customType: string, data: unknown) => {
      current.appendCustomEntry(customType, data);
    });
    const session = createReviewPilotSession({ appendEntry }, () => ({ sessionManager: current }));
    const pending = new Map<string, (result: unknown) => void>();
    mocks.runReviewer.mockImplementation(
      (invocation: { task: { id: string } }) =>
        new Promise((resolve) => {
          pending.set(invocation.task.id, resolve);
        }),
    );
    const outcomePromise = runReview({
      cwd,
      target: {},
      review: { tasks: [{ id: "alpha", mode: "change", profile: "standards" }] },
      reviewerModel,
      reviewerThinkingLevel: "max",
      pilot: { session, now: () => 1_000 },
    });
    await vi.waitFor(() => expect(pending.size).toBe(1));
    current = SessionManager.inMemory(cwd);
    pending.get("alpha")?.(completedRunResult("alpha"));
    const outcome = await outcomePromise;

    expect(outcome.kind).toBe("completed");
    expect(pilotRecords(managerA.getBranch()).map((record) => record.kind)).toEqual([
      "review-start",
    ]);
    expect(pilotRecords(current.getEntries())).toEqual([]);
    expect(appendEntry).toHaveBeenCalledTimes(1);
  });

  it("ignores start persistence failures without changing the Review result", async () => {
    resolveWithCompleted();
    const manager = SessionManager.inMemory(cwd);
    const appendEntry = vi.fn(() => {
      throw new Error("Session storage is unavailable.");
    });
    const session = createReviewPilotSession({ appendEntry }, () => ({ sessionManager: manager }));
    const outcome = await runReview({
      cwd,
      target: {},
      review: { tasks: [{ id: "alpha", mode: "change", profile: "standards" }] },
      reviewerModel,
      reviewerThinkingLevel: "max",
      pilot: { session, now: () => 1_000 },
    });

    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    expect(outcome.details.results[0]).toMatchObject({ taskId: "alpha", status: "completed" });
    expect(appendEntry).toHaveBeenCalledTimes(1);
    expect(pilotRecords(manager.getEntries())).toEqual([]);
  });

  it("keeps the Review result and leaves only the start when completion persistence fails", async () => {
    resolveWithCompleted();
    const manager = SessionManager.inMemory(cwd);
    let calls = 0;
    const appendEntry = vi.fn((customType: string, data: unknown) => {
      calls++;
      if (calls === 2) throw new Error("Completion storage is unavailable.");
      manager.appendCustomEntry(customType, data);
    });
    const session = createReviewPilotSession({ appendEntry }, () => ({ sessionManager: manager }));
    const outcome = await runReview({
      cwd,
      target: {},
      review: { tasks: [{ id: "alpha", mode: "change", profile: "standards" }] },
      reviewerModel,
      reviewerThinkingLevel: "max",
      pilot: { session, now: () => 1_000 },
    });

    expect(outcome.kind).toBe("completed");
    expect(appendEntry).toHaveBeenCalledTimes(2);
    expect(pilotRecords(manager.getBranch()).map((record) => record.kind)).toEqual([
      "review-start",
    ]);
  });

  it("writes nothing when the owning session is unavailable", async () => {
    resolveWithCompleted();
    const appendEntry = vi.fn();
    const session = createReviewPilotSession({ appendEntry }, () => undefined);
    const outcome = await runReview({
      cwd,
      target: {},
      review: { tasks: [{ id: "alpha", mode: "change", profile: "standards" }] },
      reviewerModel,
      reviewerThinkingLevel: "max",
      pilot: { session, now: () => 1_000 },
    });

    expect(outcome.kind).toBe("completed");
    expect(appendEntry).not.toHaveBeenCalled();
  });
});
