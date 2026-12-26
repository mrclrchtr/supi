import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { type SettingsModule, SUPI_SETTINGS_COLLECT_EVENT } from "@mrclrchtr/supi-core/settings";
import { getTool, getTools } from "@mrclrchtr/supi-test-utils";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import {
  finding,
  reviewerInputs,
  reviewHarness,
  submitReview,
  task,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import {
  expectStructuredOutput,
  feedbackEntries,
  foregroundResult,
  numberedFinding,
} from "../helpers/review-feedback.ts";
import { flushTasks, pilotRecords } from "../helpers/review-pilot.ts";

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

function reviewSettings(current: BackgroundHarness): SettingsModule {
  const modules: SettingsModule[] = [];
  current.pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, {
    add: (module: SettingsModule) => modules.push(module),
  });
  const review = modules.find((module) => module.id === "review");
  if (!review) throw new Error("Missing Review settings.");
  return review;
}

async function setReviewSetting(
  current: BackgroundHarness,
  fieldKey: "pilotEnabled" | "agentToolEnabled",
  value: "on" | "off",
): Promise<void> {
  await reviewSettings(current).apply({
    scope: "project",
    cwd: current.ctx.cwd,
    fieldKey,
    action: { kind: "set", value },
    ctx: current.ctx,
  });
}

async function setPilot(current: BackgroundHarness, value: "on" | "off"): Promise<void> {
  await setReviewSetting(current, "pilotEnabled", value);
}

function feedbackTool(current: BackgroundHarness) {
  return getTool(current.pi, "review_feedback") as unknown as {
    execute(
      callId: string,
      params: unknown,
      signal?: AbortSignal,
      onUpdate?: unknown,
      ctx?: unknown,
    ): Promise<AgentToolResult<Record<string, unknown>>>;
  };
}

const reviewIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("opt-in Review pilot activation", () => {
  it("keeps disabled tools inactive when pilot guidance changes under --tools", async () => {
    harness = await reviewHarness(sdk, { pilotEnabled: false, agentToolEnabled: false });
    const { pi } = harness;
    pi.setActiveTools(["read"]);
    // Pi refreshes all matching --tools names on dynamic registration, even inactive ones.
    vi.spyOn(pi, "registerTool").mockImplementation(() => {
      pi.setActiveTools(["read", "review_run", "review_feedback", "review_audit"]);
    });
    await setPilot(harness, "on");
    expect(pi.getActiveTools()).toEqual(["read"]);
  });

  it("refreshes slot availability when the additional thinking level changes with the pilot on", async () => {
    harness = await reviewHarness(sdk, {
      pilotEnabled: true,
      additionalReviewers: [{ model: "test/free" }],
      additionalReviewerThinkingLevel: "invalid",
    });
    const { ctx, pi } = harness;
    const model = ctx.model;
    if (!model) throw new Error("Missing test model");
    ctx.modelRegistry.getAvailable = () => [{ ...model, id: "free" }];
    writeFileSync(
      join(ctx.cwd, ".pi/settings.json"),
      JSON.stringify({ enabledModels: ["test/free"] }),
    );
    await pi.emit("session_start", { type: "session_start", reason: "resume" }, ctx);
    const description = () =>
      getTools(pi)
        .filter((tool) => tool.name === "review_run")
        .at(-1)?.description;
    expect(description()).toMatch(/test\/free\W+unavailable locally: invalid settings/);
    await reviewSettings(harness).apply({
      scope: "project",
      cwd: ctx.cwd,
      fieldKey: "additionalReviewerThinkingLevel",
      action: { kind: "set", value: "low" },
      ctx,
    });
    expect(description()).toMatch(/test\/free\W+available locally/);
  });

  it("keeps the pilot off by default, applies it live, and preserves Foreground identity", async () => {
    harness = await reviewHarness(
      sdk,
      { pilotEnabled: false, auditEnabled: false, additionalReviewers: [{ model: "test/free" }] },
      { persistentParent: true, pilot: { now: () => 10_000 } },
    );
    const current = harness;
    const cwd = current.ctx.cwd;
    expect(current.pi.getActiveTools()).not.toContain("review_feedback");
    expect(current.pi.getActiveTools()).toContain("review_run");

    const description = () =>
      getTools(current.pi)
        .filter((tool) => tool.name === "review_run")
        .at(-1)?.description;
    expect(description()).not.toContain("test/free");

    const unmeasured = await foregroundResult(current, sdk, { alpha: [numberedFinding(0)] });
    expect(unmeasured.details).not.toHaveProperty("executionId");
    expect(text(unmeasured)).not.toContain("Review ID:");
    expect(text(unmeasured)).not.toContain("review_feedback");
    expect(pilotRecords(current.manager.getBranch())).toEqual([]);
    expect(readReviewPilotReport({ sessionsDir: join(cwd, "sessions") }).sessions).toEqual({
      scanned: 1,
      withRecords: 0,
    });

    await setPilot(current, "on");
    expect(description()).toContain("test/free");
    expect(current.pi.getActiveTools()).toContain("review_feedback");

    const measured = await foregroundResult(current, sdk, { beta: [numberedFinding(1)] });
    const executionId = (measured.details as { executionId?: string }).executionId;
    expect(executionId).toMatch(reviewIdPattern);
    expect(text(measured)).toContain(`Review ID: ${executionId}`);
    expect(text(measured)).toContain("review_feedback");
    const records = pilotRecords(current.manager.getBranch());
    expect(records.map((record) => record.kind)).toEqual(["review-start", "review-completion"]);
    expect(records[0]).toMatchObject({
      executionId,
      delivery: "foreground",
      reviewer: { modelId: "test/model", requestedThinkingLevel: "max" },
    });
    expect(records[1]).toMatchObject({
      executionId,
      delivery: "foreground",
      status: "completed",
      reviewer: {
        modelId: "test/model",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "off",
      },
    });
    const report = readReviewPilotReport({ sessionsDir: join(cwd, "sessions") });
    expect(report.reviews).toMatchObject({
      starts: 1,
      completions: 1,
      missingCompletions: 0,
    });
    expect(report.tasks.comparisons[0]).toMatchObject({
      comparison: {
        modelId: "test/model",
        effectiveThinkingLevel: "off",
        profile: null,
        mode: "change",
      },
      context: { deliveries: { foreground: 1 }, requestedThinkingLevels: { max: 1 } },
    });

    await setPilot(current, "off");
    expect(description()).not.toContain("test/free");
    expect(current.pi.getActiveTools()).not.toContain("review_feedback");
  });

  it("feeds a measured Background Review and registered Finding Assessments to the local report", async () => {
    let clock = 10_000;
    harness = await reviewHarness(
      sdk,
      { pilotEnabled: true, auditEnabled: false },
      { persistentParent: true, pilot: { now: () => clock } },
    );
    const current = harness;
    const cwd = current.ctx.cwd;
    expect(current.pi.getActiveTools()).toContain("review_feedback");

    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    const { batchId, executionId } = started.details as {
      batchId: string;
      executionId?: string;
    };
    expect(executionId).toMatch(reviewIdPattern);
    await waitForReviewers(current, 2);
    for (const id of ["alpha", "beta"]) {
      const { child, inputs } = reviewerInputs(sdk, current, id);
      expect(inputs.customTools.map((tool) => tool.name)).not.toContain("review_feedback");
      expect(child.session.prompt.mock.calls[0]?.[0]).not.toContain("review_feedback");
    }

    clock = 15_000;
    await submitReview(sdk, current, "alpha", [numberedFinding(0), numberedFinding(1)]);
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());
    await flushTasks();
    clock = 20_000;
    await submitReview(sdk, current, "beta", [numberedFinding(2)]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    await flushTasks();

    const records = pilotRecords(current.manager.getBranch());
    expect(records.map((record) => record.kind)).toEqual(["review-start", "review-completion"]);
    expect(records[0]).toMatchObject({
      executionId,
      delivery: "background",
      reviewer: { modelId: "test/model", requestedThinkingLevel: "max" },
    });
    expect(records[1]).toMatchObject({
      executionId,
      delivery: "background",
      durationMs: 10_000,
      status: "completed",
      reviewer: {
        modelId: "test/model",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "off",
      },
      tasks: [
        { taskId: "alpha", status: "completed", durationMs: 5_000, verdict: "issues" },
        { taskId: "beta", status: "completed", durationMs: 10_000, verdict: "issues" },
      ],
    });

    const collected = await current.invoke("agent_result", { batchId });
    expect(collected.details).toMatchObject({ batchId, complete: true, executionId });
    const collectedText = text(collected);
    expect(collectedText).toContain(`Review ID: ${executionId}`);
    expect(collectedText).toContain("The configured Post-Review Policy is `verify`");
    expect(collectedText).toContain("review_feedback");
    expect(collectedText).not.toContain("Local replay:");
    const collectedDetails = collected.details as { results: Array<{ audit?: unknown }> };
    expect(collectedDetails.results.every((result) => result.audit === undefined)).toBe(true);

    const tool = feedbackTool(current);
    const partial = await tool.execute(
      "feedback-partial",
      {
        executionId,
        assessments: [
          { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
          {
            taskId: "beta",
            findingPosition: 0,
            correctness: "confirmed",
            relevance: "relevant",
            duplicateOf: { taskId: "alpha", findingPosition: 0 },
          },
        ],
      },
      undefined,
      undefined,
      current.ctx,
    );
    expect(partial.isError).toBeUndefined();
    const partialOutput = expectStructuredOutput(partial);
    expect(partialOutput).toMatchObject({
      outcome: "recorded",
      recorded: expect.arrayContaining([
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        {
          taskId: "beta",
          findingPosition: 0,
          correctness: "confirmed",
          relevance: "relevant",
          duplicateOf: { taskId: "alpha", findingPosition: 0 },
        },
      ]),
      rejected: [],
      missing: [{ taskId: "alpha", findingPosition: 1 }],
    });

    const partialReport = readReviewPilotReport({ sessionsDir: join(cwd, "sessions") });
    expect(partialReport.sessions).toEqual({ scanned: 1, withRecords: 1 });
    expect(partialReport.coverage).toMatchObject({
      records: 2,
      invalidRecords: 0,
      duplicatesSkipped: 0,
      outsideWindow: 0,
      completionsWithoutStart: 0,
      divergentFeedbackHistories: 0,
    });
    expect(partialReport.reviews).toEqual({
      excludedUsageTasksWithoutCompletion: 0,
      starts: 1,
      completions: 1,
      missingCompletions: 0,
      status: { completed: 1, failed: 0, canceled: 0 },
      failureRate: { numerator: 0, denominator: 1, rate: 0 },
      runtimeMs: { samples: 1, medianMs: 10_000, p90Ms: 10_000 },
    });
    expect(partialReport.tasks).toMatchObject({
      total: 2,
      status: { completed: 2, failed: 0, canceled: 0, timeout: 0 },
      outcomes: { clean: 0, findings: 2, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      runtimeMs: { samples: 2, medianMs: 7_500, p90Ms: 10_000 },
      assessments: {
        reported: 3,
        confirmed: 2,
        refuted: 0,
        uncertain: 0,
        unverified: 0,
        missing: 1,
        coverage: { numerator: 2, denominator: 3, rate: 2 / 3 },
        decisiveCoverage: { numerator: 2, denominator: 3, rate: 2 / 3 },
        confirmationRate: { numerator: 2, denominator: 2, rate: 1 },
      },
      usefulness: {
        hits: 0,
        reviews: 0,
        perReviewYield: { numerator: 0, denominator: 0, rate: null },
        excludedReviews: {
          missingCompletion: 0,
          incompleteResults: 0,
          unassessed: 0,
          partiallyAssessed: 1,
          unknownUsefulness: 0,
        },
      },
      context: {
        requestedThinkingLevels: { max: 2 },
        deliveries: { background: 1 },
        assessingModels: { "test/model": 2 },
      },
    });

    const completed = await tool.execute(
      "feedback-complete",
      {
        executionId,
        assessments: [
          { taskId: "alpha", findingPosition: 1, correctness: "refuted", relevance: "relevant" },
        ],
      },
      undefined,
      undefined,
      current.ctx,
    );
    expect(completed.isError).toBeUndefined();
    expect(expectStructuredOutput(completed).missing).toEqual([]);

    const report = readReviewPilotReport({ sessionsDir: join(cwd, "sessions") });
    expect(report.coverage).toMatchObject({ records: 2, duplicatesSkipped: 0 });
    expect(report.tasks.assessments).toEqual({
      reported: 3,
      confirmed: 2,
      refuted: 1,
      uncertain: 0,
      unverified: 0,
      missing: 0,
      coverage: { numerator: 3, denominator: 3, rate: 1 },
      decisiveCoverage: { numerator: 3, denominator: 3, rate: 1 },
      confirmationRate: { numerator: 2, denominator: 3, rate: 2 / 3 },
    });
    expect(report.tasks.usefulness).toEqual({
      hits: 1,
      reviews: 1,
      perReviewYield: { numerator: 1, denominator: 1, rate: 1 },
      excludedReviews: {
        missingCompletion: 0,
        incompleteResults: 0,
        unassessed: 0,
        partiallyAssessed: 0,
        unknownUsefulness: 0,
      },
    });
    expect(report.tasks.context).toMatchObject({
      requestedThinkingLevels: { max: 2 },
      deliveries: { background: 1 },
      assessingModels: { "test/model": 3 },
    });
    const group = report.tasks.comparisons.find(
      (entry) => entry.comparison.mode === "change" && entry.comparison.profile === null,
    );
    expect(group).toBeDefined();
    expect(group).toMatchObject({
      comparison: {
        modelId: "test/model",
        effectiveThinkingLevel: "off",
        profile: null,
        mode: "change",
        recovery: "none",
      },
      assessments: {
        reported: 3,
        confirmed: 2,
        refuted: 1,
        missing: 0,
        confirmationRate: { numerator: 2, denominator: 3, rate: 2 / 3 },
      },
      usefulness: {
        hits: 1,
        reviews: 1,
        perReviewYield: { numerator: 1, denominator: 1, rate: 1 },
      },
      context: {
        requestedThinkingLevels: { max: 2 },
        deliveries: { background: 1 },
        changeSizes: { reviews: 1, files: 1, additions: 1, deletions: 1 },
        assessingModels: { "test/model": 3 },
      },
    });
  });

  it("stops feedback instructions on a late Background collection after disabling the pilot", async () => {
    let clock = 10_000;
    harness = await reviewHarness(
      sdk,
      { pilotEnabled: true, auditEnabled: false },
      { persistentParent: true, pilot: { now: () => clock } },
    );
    const current = harness;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    const { batchId, executionId } = started.details as {
      batchId: string;
      executionId?: string;
    };
    await waitForReviewers(current, 1);
    clock = 15_000;
    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    await flushTasks();
    expect(current.pi.getActiveTools()).toContain("review_feedback");

    await setPilot(current, "off");
    expect(current.pi.getActiveTools()).not.toContain("review_feedback");

    const collected = await current.invoke("agent_result", { batchId });
    expect(collected.details).toMatchObject({ batchId, complete: true, executionId });
    expect(text(collected)).toContain("Review ID:");
    expect(text(collected)).toContain("The configured Post-Review Policy is `verify`");
    expect(text(collected)).toContain("Frozen value is wrong");
    expect(text(collected)).not.toContain("review_feedback");
    expect(text(collected)).not.toContain("Pass executionId");

    const records = pilotRecords(current.manager.getBranch());
    const repeated = await current.invoke("agent_result", { batchId });
    expect(text(repeated)).not.toContain("review_feedback");
    expect(pilotRecords(current.manager.getBranch())).toHaveLength(records.length);
  });

  it("omits feedback instructions and refuses feedback after disabling the pilot on a running Foreground Review", async () => {
    harness = await reviewHarness(
      sdk,
      { pilotEnabled: true, auditEnabled: false },
      { persistentParent: true, pilot: { now: () => 10_000 } },
    );
    const current = harness;
    const running = current.invoke("review_run", {
      mode: "foreground",
      tasks: [task("alpha")],
    });
    await waitForReviewers(current, 1, running);
    await setPilot(current, "off");
    expect(current.pi.getActiveTools()).not.toContain("review_feedback");

    await submitReview(sdk, current, "alpha", [numberedFinding(0)]);
    const result = await running;
    const executionId = (result.details as { executionId?: string }).executionId;
    expect(executionId).toMatch(reviewIdPattern);
    if (typeof executionId !== "string") throw new Error("Missing Review identity.");
    const report = text(result);
    expect(report).toContain(`Review ID: ${executionId}`);
    expect(report).toContain("The configured Post-Review Policy is `verify`");
    expect(report).not.toContain("review_feedback");
    expect(report).not.toContain("Pass executionId");

    const refused = await feedbackTool(current).execute(
      "feedback-after-opt-out",
      {
        executionId,
        assessments: [
          { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        ],
      },
      undefined,
      undefined,
      current.ctx,
    );
    expect(refused.isError).toBe(true);
    expect(expectStructuredOutput(refused)).toMatchObject({
      outcome: "unavailable",
      unavailableReason: "feedback-disabled",
    });
    expect(feedbackEntries(current.manager)).toEqual([]);
    expect(pilotRecords(current.manager.getBranch()).map((record) => record.kind)).toEqual([
      "review-start",
    ]);
    expect(
      readReviewPilotReport({ sessionsDir: join(current.ctx.cwd, "sessions") }).reviews,
    ).toMatchObject({ starts: 1, completions: 0, missingCompletions: 1 });
  });

  it("leaves only the start gap when the pilot is disabled during a running Background Review", async () => {
    let clock = 10_000;
    harness = await reviewHarness(
      sdk,
      { pilotEnabled: true, auditEnabled: false },
      { persistentParent: true, pilot: { now: () => clock } },
    );
    const current = harness;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    const { batchId, executionId } = started.details as {
      batchId: string;
      executionId?: string;
    };
    expect(executionId).toMatch(reviewIdPattern);
    await waitForReviewers(current, 1);

    await setPilot(current, "off");
    expect(current.pi.getActiveTools()).not.toContain("review_feedback");
    clock = 15_000;
    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    await flushTasks();

    expect(pilotRecords(current.manager.getBranch()).map((record) => record.kind)).toEqual([
      "review-start",
    ]);
    expect(
      readReviewPilotReport({ sessionsDir: join(current.ctx.cwd, "sessions") }).reviews,
    ).toMatchObject({ starts: 1, completions: 0, missingCompletions: 1 });

    const collected = await current.invoke("agent_result", { batchId });
    expect(collected.details).toMatchObject({ batchId, complete: true, executionId });
    expect(text(collected)).toContain("Review ID:");
    expect(text(collected)).not.toContain("review_feedback");
    const repeated = await current.invoke("agent_result", { batchId });
    expect(text(repeated)).not.toContain("review_feedback");
    expect(pilotRecords(current.manager.getBranch())).toHaveLength(1);
  });

  it("stops feedback instructions and refuses feedback on a late Background collection after disabling Agent tools", async () => {
    let clock = 10_000;
    harness = await reviewHarness(
      sdk,
      { pilotEnabled: true, auditEnabled: false },
      { persistentParent: true, pilot: { now: () => clock } },
    );
    const current = harness;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    const { batchId, executionId } = started.details as {
      batchId: string;
      executionId?: string;
    };
    await waitForReviewers(current, 1);
    clock = 15_000;
    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    await flushTasks();
    expect(typeof executionId).toBe("string");
    if (typeof executionId !== "string") throw new Error("Missing Review identity.");
    expect(current.pi.getActiveTools()).toContain("review_feedback");

    await setReviewSetting(current, "agentToolEnabled", "off");
    expect(current.pi.getActiveTools()).not.toContain("review_feedback");

    const collected = await current.invoke("agent_result", { batchId });
    expect(collected.details).toMatchObject({ batchId, complete: true, executionId });
    const report = text(collected);
    expect(report).toContain("Review ID:");
    expect(report).toContain("The configured Post-Review Policy is `verify`");
    expect(report).toContain("Frozen value is wrong");
    expect(report).not.toContain("review_feedback");
    expect(report).not.toContain("Pass executionId");

    const refused = await feedbackTool(current).execute(
      "feedback-with-agent-tools-off",
      {
        executionId,
        assessments: [
          { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        ],
      },
      undefined,
      undefined,
      current.ctx,
    );
    expect(refused.isError).toBe(true);
    expect(expectStructuredOutput(refused)).toMatchObject({
      outcome: "unavailable",
      unavailableReason: "feedback-disabled",
    });
    expect(feedbackEntries(current.manager)).toEqual([]);
  });
});
