import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { controlledSession, controlledUsage } from "@mrclrchtr/supi-test-utils/background";
import { repositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  REVIEW_PILOT_ENTRY_TYPE,
  type ReviewPilotTaskObservation,
} from "../../src/pilot/records.ts";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import { createPiSessionBoundary } from "../../src/session-boundary.ts";
import {
  executePreparedReview,
  prepareReview,
  runReview,
} from "../../src/tool/review_run/workflow.ts";
import type { ReviewModelSelection } from "../../src/types.ts";
import { task, waitForReviewerStartup } from "../helpers/background-review.ts";
import {
  fallbackReviewerModel,
  pilotRecords,
  reviewerModel,
  reviewerProviderAuthority,
  savedReviewRecords,
  writePilotSessionFile,
  zeroAssessmentMetrics as zeroAssessments,
  zeroUsefulnessMetrics as zeroUsefulness,
} from "../helpers/review-pilot.ts";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));

vi.setConfig({ testTimeout: 30_000 });

const initializeRepository = repositoryTemplate();

type ControlledChild = ReturnType<typeof controlledSession>;

const savedReviewer = {
  modelId: "test/reviewer",
  requestedThinkingLevel: "max",
  effectiveThinkingLevel: "high",
} as const;

const sameModelAuthority = () => reviewerProviderAuthority([reviewerModel.model]);
const fallbackAuthority = () =>
  reviewerProviderAuthority([reviewerModel.model, fallbackReviewerModel.model]);

describe("Review pilot recovery provenance in the real workflow", () => {
  let root: string;
  let cwd: string;
  let sessionsDir: string;
  let manager: SessionManager;
  let children: ControlledChild[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "supi-review-pilot-recovery-"));
    cwd = join(root, "repo");
    sessionsDir = join(root, "sessions");
    mkdirSync(cwd, { recursive: true });
    mkdirSync(sessionsDir, { recursive: true });
    initializeRepository(cwd);
    writeFileSync(join(cwd, "tracked.txt"), "frozen\n");
    vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "agent"));
    children = [];
    sdk.createAgentSession.mockImplementation(async (inputs) => {
      const child = controlledSession(
        inputs.tools,
        controlledUsage,
        inputs.sessionManager,
        inputs.settingsManager,
      );
      child.session.model = inputs.model;
      children.push(child);
      return { session: child.session, extensionsResult: { runtime: child.extensionRuntime } };
    });
    sdk.createAgentSessionRuntime.mockImplementation(async (factory, inputs) => {
      const created = await factory({ ...inputs, sessionStartEvent: { type: "session_start" } });
      const child = children.find((entry) => entry.session === created.session);
      if (!child) throw new Error("Missing controlled Reviewer Session.");
      return child.runtime;
    });
    manager = SessionManager.create(cwd, sessionsDir);
    manager.appendMessage({ role: "user", content: "Start the review.", timestamp: 1 });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  function pilotOptions(now: () => number = () => 10_000) {
    const session = createPiSessionBoundary(
      { appendEntry: (customType, data) => manager.appendCustomEntry(customType, data) },
      () => ({ sessionManager: manager }),
    );
    return { session, now };
  }

  function runSingleTaskReview(
    id: string,
    options: {
      recoveryModel?: ReviewModelSelection;
      providerAuthority?: ReturnType<typeof reviewerProviderAuthority>;
      pilot?: ReturnType<typeof pilotOptions>;
      signal?: AbortSignal;
    } = {},
  ) {
    return runReview({
      cwd,
      target: {},
      review: { tasks: [task(id)] },
      reviewerModel,
      reviewerThinkingLevel: "max",
      providerAuthority: options.providerAuthority ?? sameModelAuthority(),
      ...(options.recoveryModel ? { recoveryModel: options.recoveryModel } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      pilot: options.pilot ?? pilotOptions(),
    });
  }

  function childFor(id: string): ControlledChild {
    const child = children.find((entry) =>
      entry.session.prompt.mock.calls[0]?.[0]?.includes(`Review ${id} carefully.`),
    );
    if (!child) throw new Error(`Missing Reviewer Session for ${id}.`);
    return child;
  }

  function waitForFirstPrompt(id: string, pending: Promise<unknown>) {
    return waitForReviewerStartup(() => {
      const child = childFor(id);
      expect(child.session.prompt).toHaveBeenCalledTimes(1);
      return child;
    }, pending);
  }

  function pushEvidence(child: ControlledChild): void {
    child.session.messages.push(
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "evidence-read",
            name: "read",
            arguments: { path: "tracked.txt" },
          },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "evidence-read",
        toolName: "read",
        isError: false,
        content: [{ type: "text", text: "frozen" }],
      },
    );
  }

  function childTool(child: ControlledChild, name: string): ToolDefinition {
    const call = sdk.createAgentSession.mock.calls.find(
      ([inputs]) => inputs.sessionManager === child.session.sessionManager,
    );
    const tools = (call?.[0] as { customTools?: ToolDefinition[] } | undefined)?.customTools;
    const tool = tools?.find((entry) => entry.name === name);
    if (!tool) throw new Error(`Missing ${name}.`);
    return tool;
  }

  async function submit(child: ControlledChild, id: string): Promise<void> {
    await childTool(child, "submit_review").execute(
      "submit",
      {
        summary: `Reviewed ${id}.`,
        findings: [],
        criteriaCoverage: { status: "complete" },
      } as never,
      undefined,
      undefined,
      undefined as never,
    );
    child.finish(`Submitted ${id}.`);
  }

  async function decline(child: ControlledChild): Promise<void> {
    await childTool(child, "decline_review_recovery").execute(
      "decline",
      { reason: "Retained history is insufficient." } as never,
      undefined,
      undefined,
      undefined as never,
    );
    child.finish("Declined recovery.");
  }

  function completionRecord() {
    const completion = pilotRecords(manager.getBranch()).find(
      (record) => record.kind === "review-completion",
    );
    if (completion?.kind !== "review-completion") throw new Error("Missing completion record.");
    return completion;
  }

  function expectSavedRecordsValid(recordCount: number) {
    const report = readReviewPilotReport({ sessionsDir });
    expect(report.sessions).toEqual({ scanned: 1, withRecords: 1 });
    expect(report.coverage).toMatchObject({
      records: recordCount,
      invalidRecords: 0,
      duplicatesSkipped: 0,
      outsideWindow: 0,
      completionsWithoutStart: 0,
    });
    return report;
  }

  it("records actual effective levels without recovery for a clean task", async () => {
    const pending = runSingleTaskReview("clean");
    const child = await waitForFirstPrompt("clean", pending);
    await submit(child, "clean");

    expect(await pending).toMatchObject({ kind: "completed" });
    const completion = completionRecord();
    expect(completion).toMatchObject({
      reviewer: {
        modelId: "test/reviewer",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "high",
      },
      tasks: [
        {
          taskId: "clean",
          status: "completed",
          modelId: "test/reviewer",
          requestedThinkingLevel: "max",
          effectiveThinkingLevel: "high",
          verdict: "pass",
        },
      ],
    });
    expect(completion.tasks[0]).not.toHaveProperty("recovery");
    const report = expectSavedRecordsValid(2);
    expect(report.recovery).toMatchObject({
      tasks: 1,
      attempted: 0,
      incidence: { numerator: 0, denominator: 1, rate: 0 },
      outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
      byStartingModel: [
        {
          modelId: "test/reviewer",
          tasks: 1,
          attempted: 0,
          attempts: [],
        },
      ],
    });
    expect(report.tasks.comparisons[0]?.comparison.recovery).toBe("none");
  });

  it("measures the full task interval including same-model recovery exactly once", async () => {
    let clock = 1_000;
    const prepared = await prepareReview({
      cwd,
      target: {},
      review: { tasks: [task("clean"), task("recovered")] },
      reviewerModel,
      reviewerThinkingLevel: "max",
      providerAuthority: sameModelAuthority(),
      pilot: pilotOptions(() => clock),
    });
    if (prepared.kind !== "prepared") throw new Error(prepared.reason);
    const settled = new Map<string, Promise<void>>();
    const release = new Map<string, () => void>();
    for (const id of ["clean", "recovered"]) {
      settled.set(
        id,
        new Promise<void>((resolve) => {
          release.set(id, resolve);
        }),
      );
    }
    clock = 2_000;
    const executed = executePreparedReview(prepared.review, {
      batch: {
        batchId: "pilot-recovery-batch",
        runKeys: new Map(),
        onTaskResult: (result) => release.get(result.taskId)?.(),
      },
    });
    const clean = await waitForFirstPrompt("clean", executed);
    const recovered = await waitForFirstPrompt("recovered", executed);

    pushEvidence(recovered);
    recovered.failProvider("Provider unavailable");
    await vi.waitFor(() => expect(recovered.session.prompt).toHaveBeenCalledTimes(2));

    clock = 4_000;
    await submit(clean, "clean");
    await settled.get("clean");
    clock = 5_000;
    await submit(recovered, "recovered");
    await settled.get("recovered");
    const outcome = await executed;

    expect(outcome.kind).toBe("completed");
    const completion = completionRecord();
    expect(completion.startedAt).toBe(new Date(1_000).toISOString());
    expect(completion.settledAt).toBe(new Date(5_000).toISOString());
    expect(completion.durationMs).toBe(4_000);
    expect(completion.reviewer).toEqual({
      modelId: "test/reviewer",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "high",
    });
    const cleanTask = completion.tasks.find((entry) => entry.taskId === "clean");
    const recoveredTask = completion.tasks.find((entry) => entry.taskId === "recovered");
    expect(cleanTask).toMatchObject({ durationMs: 2_000, status: "completed", verdict: "pass" });
    expect(cleanTask).not.toHaveProperty("recovery");
    expect(recoveredTask).toMatchObject({
      durationMs: 3_000,
      status: "completed",
      verdict: "pass",
      modelId: "test/reviewer",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "high",
      recovery: {
        status: "succeeded",
        attempts: [{ kind: "submission-recovery", modelId: "test/reviewer", outcome: "submitted" }],
      },
    });
    // Whole-Review wall time is counted once; parallel task intervals are not summed or attributed.
    expect(completion.durationMs).not.toBe(
      (cleanTask?.durationMs ?? 0) + (recoveredTask?.durationMs ?? 0),
    );
    expect(completion.durationMs).not.toBe(recoveredTask?.durationMs);
    const report = expectSavedRecordsValid(2);
    expect(report.recovery).toEqual({
      tasks: 2,
      attempted: 1,
      incidence: { numerator: 1, denominator: 2, rate: 0.5 },
      outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      runtimeMs: { samples: 1, medianMs: 3_000, p90Ms: 3_000 },
      byStartingModel: [
        {
          modelId: "test/reviewer",
          tasks: 2,
          attempted: 1,
          incidence: { numerator: 1, denominator: 2, rate: 0.5 },
          outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          runtimeMs: { samples: 1, medianMs: 3_000, p90Ms: 3_000 },
          attempts: [
            {
              kind: "submission-recovery",
              modelId: "test/reviewer",
              outcome: "submitted",
              attempts: 1,
            },
          ],
        },
      ],
    });
    const comparisons = report.tasks.comparisons.filter(
      (group) => group.comparison.modelId === "test/reviewer",
    );
    expect(
      comparisons.map((group) => ({
        recovery: group.comparison.recovery,
        total: group.total,
        runtimeMs: group.runtimeMs,
        outcomes: group.outcomes,
      })),
    ).toEqual([
      {
        recovery: "attempted",
        total: 1,
        runtimeMs: { samples: 1, medianMs: 3_000, p90Ms: 3_000 },
        outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      },
      {
        recovery: "none",
        total: 1,
        runtimeMs: { samples: 1, medianMs: 2_000, p90Ms: 2_000 },
        outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      },
    ]);
  });

  it("keeps the original reviewer when a distinct model only helps submit", async () => {
    const pending = runSingleTaskReview("submission", {
      recoveryModel: fallbackReviewerModel,
      providerAuthority: fallbackAuthority(),
    });
    const child = await waitForFirstPrompt("submission", pending);
    pushEvidence(child);
    child.failProvider("Provider unavailable");
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
    child.finish("No report");
    pushEvidence(child);
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(3));
    expect(child.session.setModel).toHaveBeenCalledWith(fallbackReviewerModel.model);
    expect(child.session.setThinkingLevel).toHaveBeenCalledWith("low");
    await submit(child, "submission");

    expect(await pending).toMatchObject({ kind: "completed" });
    const completion = completionRecord();
    expect(completion.reviewer).toEqual({
      modelId: "test/reviewer",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "high",
    });
    expect(completion.tasks[0]).toMatchObject({
      taskId: "submission",
      status: "completed",
      verdict: "pass",
      modelId: "test/reviewer",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "high",
      recovery: {
        status: "succeeded",
        attempts: [
          { kind: "submission-recovery", modelId: "test/reviewer", outcome: "no-terminal-output" },
          { kind: "submission-recovery", modelId: "other/fallback", outcome: "submitted" },
        ],
      },
    });
    const report = expectSavedRecordsValid(2);
    expect(report.recovery.byStartingModel).toMatchObject([
      {
        modelId: "test/reviewer",
        tasks: 1,
        attempted: 1,
        attempts: [
          {
            kind: "submission-recovery",
            modelId: "other/fallback",
            outcome: "submitted",
            attempts: 1,
          },
          {
            kind: "submission-recovery",
            modelId: "test/reviewer",
            outcome: "no-terminal-output",
            attempts: 1,
          },
        ],
      },
    ]);
    expect(report.tasks.comparisons[0]?.comparison).toMatchObject({
      modelId: "test/reviewer",
      recovery: "attempted",
    });
  });

  it("attributes a fresh inspection to the fallback model and its effective level", async () => {
    const pending = runSingleTaskReview("fallback", {
      recoveryModel: fallbackReviewerModel,
      providerAuthority: fallbackAuthority(),
    });
    const child = await waitForFirstPrompt("fallback", pending);
    child.failProvider("Provider unavailable");
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
    expect(child.session.setModel).toHaveBeenCalledWith(fallbackReviewerModel.model);
    expect(child.session.setThinkingLevel).toHaveBeenCalledWith("off");
    pushEvidence(child);
    await submit(child, "fallback");

    expect(await pending).toMatchObject({ kind: "completed" });
    const completion = completionRecord();
    expect(completion.reviewer).toEqual({
      modelId: "test/reviewer",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "high",
    });
    expect(completion.tasks[0]).toMatchObject({
      taskId: "fallback",
      status: "completed",
      verdict: "pass",
      modelId: "other/fallback",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "off",
      recovery: {
        status: "succeeded",
        attempts: [{ kind: "fresh-inspection", modelId: "other/fallback", outcome: "submitted" }],
      },
    });
    const report = expectSavedRecordsValid(2);
    expect(report.recovery.byStartingModel).toMatchObject([
      {
        modelId: "test/reviewer",
        tasks: 1,
        attempted: 1,
        attempts: [
          {
            kind: "fresh-inspection",
            modelId: "other/fallback",
            outcome: "submitted",
            attempts: 1,
          },
        ],
      },
    ]);
    expect(report.tasks.comparisons[0]?.comparison).toEqual({
      modelId: "other/fallback",
      effectiveThinkingLevel: "off",
      profile: null,
      mode: "change",
      recovery: "attempted",
    });
  });

  it("keeps declined and model-switch-failed recovery without a Task Verdict", async () => {
    const pending = runReview({
      cwd,
      target: {},
      review: { tasks: [task("declined"), task("blocked")] },
      reviewerModel,
      reviewerThinkingLevel: "max",
      recoveryModel: fallbackReviewerModel,
      providerAuthority: sameModelAuthority(),
      pilot: pilotOptions(),
    });
    const declined = await waitForFirstPrompt("declined", pending);
    const blocked = await waitForFirstPrompt("blocked", pending);
    pushEvidence(declined);
    declined.failProvider("Provider unavailable");
    await vi.waitFor(() => expect(declined.session.prompt).toHaveBeenCalledTimes(2));
    await decline(declined);
    blocked.failProvider("Provider unavailable");
    expect(blocked.session.prompt).toHaveBeenCalledTimes(1);

    const outcome = await pending;
    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    const results = new Map(outcome.details.results.map((result) => [result.taskId, result]));
    expect(results.get("declined")).toMatchObject({
      status: "failed",
      modelId: "test/reviewer",
      submissionRecovery: {
        status: "declined",
        attempts: [{ modelId: "test/reviewer", outcome: "declined" }],
      },
    });
    expect(results.get("blocked")).toMatchObject({
      status: "failed",
      modelId: "test/reviewer",
    });
    expect(results.get("blocked")).not.toHaveProperty("submissionRecovery");
    for (const result of results.values()) expect(result).not.toHaveProperty("verdict");

    const completion = completionRecord();
    expect(completion.tasks).toMatchObject([
      {
        taskId: "declined",
        status: "failed",
        modelId: "test/reviewer",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "high",
        recovery: {
          status: "declined",
          attempts: [
            { kind: "submission-recovery", modelId: "test/reviewer", outcome: "declined" },
          ],
        },
      },
      {
        taskId: "blocked",
        status: "failed",
        modelId: "test/reviewer",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "high",
        recovery: {
          status: "exhausted",
          attempts: [
            { kind: "fresh-inspection", modelId: "other/fallback", outcome: "model-switch-failed" },
          ],
        },
      },
    ]);
    for (const task of completion.tasks) expect(task).not.toHaveProperty("verdict");
    const report = expectSavedRecordsValid(2);
    expect(report.recovery).toMatchObject({
      tasks: 2,
      attempted: 2,
      incidence: { numerator: 2, denominator: 2, rate: 1 },
      outcomes: { clean: 0, failed: 2 },
      byStartingModel: [
        {
          modelId: "test/reviewer",
          tasks: 2,
          attempted: 2,
          outcomes: { clean: 0, failed: 2 },
          attempts: [
            {
              kind: "fresh-inspection",
              modelId: "other/fallback",
              outcome: "model-switch-failed",
              attempts: 1,
            },
            {
              kind: "submission-recovery",
              modelId: "test/reviewer",
              outcome: "declined",
              attempts: 1,
            },
          ],
        },
      ],
    });
  });

  it("groups a task canceled during same-model Submission Recovery as attempted", async () => {
    const controller = new AbortController();
    const pending = runSingleTaskReview("interrupted", { signal: controller.signal });
    const child = await waitForFirstPrompt("interrupted", pending);
    pushEvidence(child);
    child.failProvider("Provider unavailable");
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
    controller.abort();

    const outcome = await pending;
    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    const results = new Map(outcome.details.results.map((entry) => [entry.taskId, entry]));
    expect(results.get("interrupted")).toMatchObject({
      taskId: "interrupted",
      status: "canceled",
      modelId: "test/reviewer",
    });
    expect(results.get("interrupted")).not.toHaveProperty("submissionRecovery");

    const completion = completionRecord();
    expect(completion.tasks).toMatchObject([
      {
        taskId: "interrupted",
        status: "canceled",
        modelId: "test/reviewer",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "high",
        recovery: {
          status: "exhausted",
          attempts: [
            {
              kind: "submission-recovery",
              modelId: "test/reviewer",
              outcome: "no-terminal-output",
            },
          ],
        },
      },
    ]);
    const report = expectSavedRecordsValid(2);
    expect(report.recovery).toMatchObject({
      tasks: 1,
      attempted: 1,
      incidence: { numerator: 1, denominator: 1, rate: 1 },
      outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 1, timeout: 0 },
      byStartingModel: [
        {
          modelId: "test/reviewer",
          tasks: 1,
          attempted: 1,
          outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 1, timeout: 0 },
          attempts: [
            {
              kind: "submission-recovery",
              modelId: "test/reviewer",
              outcome: "no-terminal-output",
              attempts: 1,
            },
          ],
        },
      ],
    });
    expect(report.tasks.comparisons).toMatchObject([
      {
        comparison: {
          modelId: "test/reviewer",
          effectiveThinkingLevel: "high",
          profile: null,
          mode: "change",
          recovery: "attempted",
        },
        total: 1,
        status: { completed: 0, failed: 0, canceled: 1, timeout: 0 },
      },
    ]);
  });

  it("preserves earlier recovery attempts and an interrupted model switch on cancellation", async () => {
    const controller = new AbortController();
    const pending = runSingleTaskReview("switching", {
      recoveryModel: fallbackReviewerModel,
      providerAuthority: fallbackAuthority(),
      signal: controller.signal,
    });
    const child = await waitForFirstPrompt("switching", pending);
    pushEvidence(child);
    child.failProvider("Provider unavailable");
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
    child.session.setModel.mockImplementationOnce(async () => {
      controller.abort();
    });
    child.finish("No report");
    pushEvidence(child);
    await vi.waitFor(() => expect(child.session.setModel).toHaveBeenCalledTimes(1));

    const outcome = await pending;
    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    const results = new Map(outcome.details.results.map((entry) => [entry.taskId, entry]));
    expect(results.get("switching")).toMatchObject({
      taskId: "switching",
      status: "canceled",
      modelId: "test/reviewer",
    });
    expect(results.get("switching")).not.toHaveProperty("submissionRecovery");

    const completion = completionRecord();
    expect(completion.tasks).toMatchObject([
      {
        taskId: "switching",
        status: "canceled",
        recovery: {
          status: "exhausted",
          attempts: [
            {
              kind: "submission-recovery",
              modelId: "test/reviewer",
              outcome: "no-terminal-output",
            },
            {
              kind: "submission-recovery",
              modelId: "other/fallback",
              outcome: "no-terminal-output",
            },
          ],
        },
      },
    ]);
    const report = expectSavedRecordsValid(2);
    expect(report.recovery).toMatchObject({
      tasks: 1,
      attempted: 1,
      outcomes: { canceled: 1 },
      byStartingModel: [
        {
          modelId: "test/reviewer",
          attempts: [
            {
              kind: "submission-recovery",
              modelId: "other/fallback",
              outcome: "no-terminal-output",
              attempts: 1,
            },
            {
              kind: "submission-recovery",
              modelId: "test/reviewer",
              outcome: "no-terminal-output",
              attempts: 1,
            },
          ],
        },
      ],
    });
  });

  it("records an interrupted fresh inspection with its fallback model on cancellation", async () => {
    const controller = new AbortController();
    const pending = runSingleTaskReview("fresh", {
      recoveryModel: fallbackReviewerModel,
      providerAuthority: fallbackAuthority(),
      signal: controller.signal,
    });
    const child = await waitForFirstPrompt("fresh", pending);
    child.failProvider("Provider unavailable");
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
    expect(child.session.setModel).toHaveBeenCalledWith(fallbackReviewerModel.model);
    expect(child.session.setThinkingLevel).toHaveBeenCalledWith("off");
    controller.abort();

    const outcome = await pending;
    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    const results = new Map(outcome.details.results.map((entry) => [entry.taskId, entry]));
    expect(results.get("fresh")).toMatchObject({
      taskId: "fresh",
      status: "canceled",
      modelId: "other/fallback",
      effectiveThinkingLevel: "off",
    });
    expect(results.get("fresh")).not.toHaveProperty("submissionRecovery");

    const completion = completionRecord();
    expect(completion.tasks).toMatchObject([
      {
        taskId: "fresh",
        status: "canceled",
        modelId: "other/fallback",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "off",
        recovery: {
          status: "exhausted",
          attempts: [
            {
              kind: "fresh-inspection",
              modelId: "other/fallback",
              outcome: "no-terminal-output",
            },
          ],
        },
      },
    ]);
    const report = expectSavedRecordsValid(2);
    expect(report.recovery).toMatchObject({
      tasks: 1,
      attempted: 1,
      outcomes: { canceled: 1 },
      byStartingModel: [
        {
          modelId: "test/reviewer",
          attempts: [
            {
              kind: "fresh-inspection",
              modelId: "other/fallback",
              outcome: "no-terminal-output",
              attempts: 1,
            },
          ],
        },
      ],
    });
    expect(report.tasks.comparisons).toMatchObject([
      {
        comparison: {
          modelId: "other/fallback",
          effectiveThinkingLevel: "off",
          profile: null,
          mode: "change",
          recovery: "attempted",
        },
        total: 1,
        status: { completed: 0, failed: 0, canceled: 1, timeout: 0 },
      },
    ]);
  });

  it("derives the pilot recovery status from a provider-failed last attempt after submit", async () => {
    const pending = runSingleTaskReview("provider-failed");
    const child = await waitForFirstPrompt("provider-failed", pending);
    pushEvidence(child);
    child.failProvider("Provider unavailable");
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
    await childTool(child, "submit_review").execute(
      "submit",
      {
        summary: "Submitted before the provider failed.",
        findings: [],
        criteriaCoverage: { status: "complete" },
      } as never,
      undefined,
      undefined,
      undefined as never,
    );
    child.failProvider("Provider failed after submit");

    const outcome = await pending;
    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    const results = new Map(outcome.details.results.map((entry) => [entry.taskId, entry]));
    expect(results.get("provider-failed")).toMatchObject({
      status: "failed",
      submissionRecovery: {
        status: "succeeded",
        attempts: [{ modelId: "test/reviewer", outcome: "provider-failed" }],
      },
    });

    const completion = completionRecord();
    expect(completion.tasks[0]).toMatchObject({
      taskId: "provider-failed",
      status: "failed",
      recovery: {
        status: "exhausted",
        attempts: [
          { kind: "submission-recovery", modelId: "test/reviewer", outcome: "provider-failed" },
        ],
      },
    });
    const report = expectSavedRecordsValid(2);
    expect(report.recovery.attempted).toBe(1);
  });

  it("derives the pilot recovery status when an interrupted recovery turn submitted", async () => {
    const controller = new AbortController();
    const pending = runSingleTaskReview("interrupted-submit", { signal: controller.signal });
    const child = await waitForFirstPrompt("interrupted-submit", pending);
    pushEvidence(child);
    child.failProvider("Provider unavailable");
    await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
    await childTool(child, "submit_review").execute(
      "submit",
      {
        summary: "Submitted before interruption.",
        findings: [],
        criteriaCoverage: { status: "complete" },
      } as never,
      undefined,
      undefined,
      undefined as never,
    );
    // Keep the recovery prompt pending so cancellation settles before the turn outcome is reported.
    child.session.abort.mockImplementation(async () => {});
    controller.abort();

    const outcome = await pending;
    child.finish("Late completion.");
    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    const results = new Map(outcome.details.results.map((entry) => [entry.taskId, entry]));
    expect(results.get("interrupted-submit")).toMatchObject({
      taskId: "interrupted-submit",
      status: "canceled",
      modelId: "test/reviewer",
    });
    expect(results.get("interrupted-submit")).not.toHaveProperty("submissionRecovery");

    const completion = completionRecord();
    expect(completion.tasks[0]).toMatchObject({
      taskId: "interrupted-submit",
      status: "canceled",
      recovery: {
        status: "exhausted",
        attempts: [
          {
            kind: "submission-recovery",
            modelId: "test/reviewer",
            outcome: "no-terminal-output",
          },
        ],
      },
    });
    const report = expectSavedRecordsValid(2);
    expect(report.recovery.attempted).toBe(1);
    expect(report.tasks.comparisons[0]).toMatchObject({
      comparison: { recovery: "attempted" },
      status: { canceled: 1 },
    });
  });

  it("reports recovery incidence and separates attempted recovery groups in saved sessions", () => {
    const directory = join(root, "report-sessions");
    mkdirSync(directory, { recursive: true });
    const completedTask = (options: {
      taskId: string;
      durationMs: number;
      modelId?: string;
      effectiveThinkingLevel?: ReviewPilotTaskObservation["effectiveThinkingLevel"];
      recovery?: ReviewPilotTaskObservation["recovery"];
    }): ReviewPilotTaskObservation => ({
      taskId: options.taskId,
      mode: "change",
      profile: "standards",
      status: "completed",
      durationMs: options.durationMs,
      modelId: options.modelId ?? "test/reviewer",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: options.effectiveThinkingLevel ?? "high",
      verdict: "pass",
      criteriaCoverage: "complete",
      ...(options.recovery ? { recovery: options.recovery } : {}),
    });
    const records = [
      ...savedReviewRecords({
        executionId: "exec-clean",
        projectKey: "project-clean",
        startedAt: "2026-12-01T10:00:00.000Z",
        durationMs: 2_000,
        reviewer: savedReviewer,
        tasks: [completedTask({ taskId: "clean", durationMs: 2_000 })],
      }),
      ...savedReviewRecords({
        executionId: "exec-same-model",
        projectKey: "project-same-model",
        startedAt: "2026-12-01T10:05:00.000Z",
        durationMs: 3_000,
        reviewer: savedReviewer,
        tasks: [
          completedTask({
            taskId: "same-model",
            durationMs: 3_000,
            recovery: {
              status: "succeeded",
              attempts: [
                { kind: "submission-recovery", modelId: "test/reviewer", outcome: "submitted" },
              ],
            },
          }),
        ],
      }),
      ...savedReviewRecords({
        executionId: "exec-distinct-submit",
        projectKey: "project-distinct-submit",
        startedAt: "2026-12-01T10:10:00.000Z",
        durationMs: 4_000,
        reviewer: savedReviewer,
        tasks: [
          completedTask({
            taskId: "distinct-submit",
            durationMs: 4_000,
            recovery: {
              status: "succeeded",
              attempts: [
                {
                  kind: "submission-recovery",
                  modelId: "test/reviewer",
                  outcome: "no-terminal-output",
                },
                { kind: "submission-recovery", modelId: "other/fallback", outcome: "submitted" },
              ],
            },
          }),
        ],
      }),
      ...savedReviewRecords({
        executionId: "exec-fresh",
        projectKey: "project-fresh",
        startedAt: "2026-12-01T10:15:00.000Z",
        durationMs: 5_000,
        reviewer: savedReviewer,
        tasks: [
          completedTask({
            taskId: "fresh",
            durationMs: 5_000,
            modelId: "other/fallback",
            effectiveThinkingLevel: "off",
            recovery: {
              status: "succeeded",
              attempts: [
                { kind: "fresh-inspection", modelId: "other/fallback", outcome: "submitted" },
              ],
            },
          }),
        ],
      }),
      ...savedReviewRecords({
        executionId: "exec-failed-recovery",
        projectKey: "project-failed-recovery",
        startedAt: "2026-12-01T10:20:00.000Z",
        durationMs: 6_000,
        reviewer: savedReviewer,
        tasks: [
          {
            taskId: "failed-recovery",
            mode: "change",
            profile: "standards",
            status: "failed",
            durationMs: 6_000,
            modelId: "test/reviewer",
            requestedThinkingLevel: "max",
            effectiveThinkingLevel: "high",
            failureCode: "missing-structured-output",
            recovery: {
              status: "exhausted",
              attempts: [
                {
                  kind: "submission-recovery",
                  modelId: "test/reviewer",
                  outcome: "no-terminal-output",
                },
                {
                  kind: "submission-recovery",
                  modelId: "other/fallback",
                  outcome: "model-switch-failed",
                },
              ],
            },
          },
        ],
      }),
      ...savedReviewRecords({
        executionId: "exec-quiet",
        projectKey: "project-quiet",
        startedAt: "2026-12-01T10:25:00.000Z",
        durationMs: 1_000,
        reviewer: {
          modelId: "test/quiet",
          requestedThinkingLevel: "medium",
          effectiveThinkingLevel: "medium",
        },
        tasks: [
          {
            taskId: "quiet-clean",
            mode: "change",
            profile: "standards",
            status: "completed",
            durationMs: 1_000,
            modelId: "test/quiet",
            requestedThinkingLevel: "medium",
            effectiveThinkingLevel: "medium",
            verdict: "pass",
            criteriaCoverage: "complete",
          },
        ],
      }),
    ];
    writePilotSessionFile(directory, records);

    const report = readReviewPilotReport({ sessionsDir: directory });

    expect(report.sessions).toEqual({ scanned: 1, withRecords: 1 });
    expect(report.coverage).toEqual({
      records: 12,
      invalidRecords: 0,
      duplicatesSkipped: 0,
      outsideWindow: 0,
      completionsWithoutStart: 0,
      divergentFeedbackHistories: 0,
    });
    expect(report.recovery).toEqual({
      tasks: 6,
      attempted: 4,
      incidence: { numerator: 4, denominator: 6, rate: 4 / 6 },
      outcomes: { clean: 3, findings: 0, incomplete: 0, failed: 1, canceled: 0, timeout: 0 },
      runtimeMs: { samples: 4, medianMs: 4_500, p90Ms: 6_000 },
      byStartingModel: [
        {
          modelId: "test/quiet",
          tasks: 1,
          attempted: 0,
          incidence: { numerator: 0, denominator: 1, rate: 0 },
          outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
          attempts: [],
        },
        {
          modelId: "test/reviewer",
          tasks: 5,
          attempted: 4,
          incidence: { numerator: 4, denominator: 5, rate: 0.8 },
          outcomes: { clean: 3, findings: 0, incomplete: 0, failed: 1, canceled: 0, timeout: 0 },
          runtimeMs: { samples: 4, medianMs: 4_500, p90Ms: 6_000 },
          attempts: [
            {
              kind: "fresh-inspection",
              modelId: "other/fallback",
              outcome: "submitted",
              attempts: 1,
            },
            {
              kind: "submission-recovery",
              modelId: "other/fallback",
              outcome: "model-switch-failed",
              attempts: 1,
            },
            {
              kind: "submission-recovery",
              modelId: "other/fallback",
              outcome: "submitted",
              attempts: 1,
            },
            {
              kind: "submission-recovery",
              modelId: "test/reviewer",
              outcome: "no-terminal-output",
              attempts: 2,
            },
            {
              kind: "submission-recovery",
              modelId: "test/reviewer",
              outcome: "submitted",
              attempts: 1,
            },
          ],
        },
      ],
    });
    expect(report.tasks).toEqual({
      total: 6,
      status: { completed: 5, failed: 1, canceled: 0, timeout: 0 },
      outcomes: { clean: 5, findings: 0, incomplete: 0, failed: 1, canceled: 0, timeout: 0 },
      failureRate: { numerator: 1, denominator: 6, rate: 1 / 6 },
      runtimeMs: { samples: 6, medianMs: 3_500, p90Ms: 6_000 },
      assessments: zeroAssessments,
      usefulness: {
        ...zeroUsefulness,
        excludedReviews: {
          missingCompletion: 0,
          incompleteResults: 6,
          unassessed: 0,
          partiallyAssessed: 0,
          unknownUsefulness: 0,
        },
      },
      context: {
        requestedThinkingLevels: { max: 5, medium: 1 },
        projects: {
          "project-clean": 1,
          "project-distinct-submit": 1,
          "project-failed-recovery": 1,
          "project-fresh": 1,
          "project-quiet": 1,
          "project-same-model": 1,
        },
        deliveries: { foreground: 6 },
        changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
        assessingModels: {},
      },
      comparisons: [
        {
          comparison: {
            modelId: "other/fallback",
            effectiveThinkingLevel: "off",
            profile: "standards",
            mode: "change",
            recovery: "attempted",
          },
          total: 1,
          status: { completed: 1, failed: 0, canceled: 0, timeout: 0 },
          outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          failureRate: { numerator: 0, denominator: 1, rate: 0 },
          runtimeMs: { samples: 1, medianMs: 5_000, p90Ms: 5_000 },
          assessments: zeroAssessments,
          usefulness: zeroUsefulness,
          context: {
            requestedThinkingLevels: { max: 1 },
            projects: { "project-fresh": 1 },
            deliveries: { foreground: 1 },
            changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
            assessingModels: {},
          },
        },
        {
          comparison: {
            modelId: "test/quiet",
            effectiveThinkingLevel: "medium",
            profile: "standards",
            mode: "change",
            recovery: "none",
          },
          total: 1,
          status: { completed: 1, failed: 0, canceled: 0, timeout: 0 },
          outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          failureRate: { numerator: 0, denominator: 1, rate: 0 },
          runtimeMs: { samples: 1, medianMs: 1_000, p90Ms: 1_000 },
          assessments: zeroAssessments,
          usefulness: zeroUsefulness,
          context: {
            requestedThinkingLevels: { medium: 1 },
            projects: { "project-quiet": 1 },
            deliveries: { foreground: 1 },
            changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
            assessingModels: {},
          },
        },
        {
          comparison: {
            modelId: "test/reviewer",
            effectiveThinkingLevel: "high",
            profile: "standards",
            mode: "change",
            recovery: "attempted",
          },
          total: 3,
          status: { completed: 2, failed: 1, canceled: 0, timeout: 0 },
          outcomes: { clean: 2, findings: 0, incomplete: 0, failed: 1, canceled: 0, timeout: 0 },
          failureRate: { numerator: 1, denominator: 3, rate: 1 / 3 },
          runtimeMs: { samples: 3, medianMs: 4_000, p90Ms: 6_000 },
          assessments: zeroAssessments,
          usefulness: zeroUsefulness,
          context: {
            requestedThinkingLevels: { max: 3 },
            projects: {
              "project-distinct-submit": 1,
              "project-failed-recovery": 1,
              "project-same-model": 1,
            },
            deliveries: { foreground: 3 },
            changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
            assessingModels: {},
          },
        },
        {
          comparison: {
            modelId: "test/reviewer",
            effectiveThinkingLevel: "high",
            profile: "standards",
            mode: "change",
            recovery: "none",
          },
          total: 1,
          status: { completed: 1, failed: 0, canceled: 0, timeout: 0 },
          outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          failureRate: { numerator: 0, denominator: 1, rate: 0 },
          runtimeMs: { samples: 1, medianMs: 2_000, p90Ms: 2_000 },
          assessments: zeroAssessments,
          usefulness: zeroUsefulness,
          context: {
            requestedThinkingLevels: { max: 1 },
            projects: { "project-clean": 1 },
            deliveries: { foreground: 1 },
            changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
            assessingModels: {},
          },
        },
      ],
    });
    expect(JSON.stringify(report)).not.toContain("exec-");
  });

  it("groups canceled and timed-out tasks with interrupted recovery as attempted in saved sessions", () => {
    const directory = join(root, "interrupted-report-sessions");
    mkdirSync(directory, { recursive: true });
    const records = [
      ...savedReviewRecords({
        executionId: "exec-interrupted",
        projectKey: "project-interrupted",
        startedAt: "2026-12-01T11:00:00.000Z",
        durationMs: 5_000,
        reviewer: savedReviewer,
        tasks: [
          {
            taskId: "canceled",
            mode: "change",
            profile: "standards",
            status: "canceled",
            durationMs: 2_000,
            modelId: "test/reviewer",
            requestedThinkingLevel: "max",
            effectiveThinkingLevel: "high",
            recovery: {
              status: "exhausted",
              attempts: [
                {
                  kind: "submission-recovery",
                  modelId: "test/reviewer",
                  outcome: "no-terminal-output",
                },
              ],
            },
          },
          {
            taskId: "timed-out",
            mode: "state",
            profile: null,
            status: "timeout",
            durationMs: 3_000,
            modelId: "test/reviewer",
            requestedThinkingLevel: "max",
            effectiveThinkingLevel: "high",
            recovery: {
              status: "exhausted",
              attempts: [
                {
                  kind: "fresh-inspection",
                  modelId: "other/fallback",
                  outcome: "no-terminal-output",
                },
              ],
            },
          },
        ],
      }),
    ];
    writePilotSessionFile(directory, records);

    const report = readReviewPilotReport({ sessionsDir: directory });

    expect(report.coverage).toMatchObject({ records: 2, invalidRecords: 0 });
    expect(report.tasks).toMatchObject({
      total: 2,
      status: { completed: 0, failed: 0, canceled: 1, timeout: 1 },
      outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 1, timeout: 1 },
    });
    expect(report.recovery).toEqual({
      tasks: 2,
      attempted: 2,
      incidence: { numerator: 2, denominator: 2, rate: 1 },
      outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 1, timeout: 1 },
      runtimeMs: { samples: 2, medianMs: 2_500, p90Ms: 3_000 },
      byStartingModel: [
        {
          modelId: "test/reviewer",
          tasks: 2,
          attempted: 2,
          incidence: { numerator: 2, denominator: 2, rate: 1 },
          outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 1, timeout: 1 },
          runtimeMs: { samples: 2, medianMs: 2_500, p90Ms: 3_000 },
          attempts: [
            {
              kind: "fresh-inspection",
              modelId: "other/fallback",
              outcome: "no-terminal-output",
              attempts: 1,
            },
            {
              kind: "submission-recovery",
              modelId: "test/reviewer",
              outcome: "no-terminal-output",
              attempts: 1,
            },
          ],
        },
      ],
    });
    expect(report.tasks.comparisons.map((group) => group.comparison)).toEqual([
      {
        modelId: "test/reviewer",
        effectiveThinkingLevel: "high",
        profile: null,
        mode: "state",
        recovery: "attempted",
      },
      {
        modelId: "test/reviewer",
        effectiveThinkingLevel: "high",
        profile: "standards",
        mode: "change",
        recovery: "attempted",
      },
    ]);
  });

  it("rejects inconsistent persisted recovery provenance in the saved-session reader", () => {
    const directory = join(root, "validation-sessions");
    mkdirSync(directory, { recursive: true });
    const completion = (executionId: string, recovery: unknown) => ({
      type: "custom",
      id: executionId,
      parentId: null,
      timestamp: "2026-12-01T00:00:00.000Z",
      customType: REVIEW_PILOT_ENTRY_TYPE,
      data: {
        version: 1,
        kind: "review-completion",
        executionId,
        startedAt: "2026-12-01T00:00:00.000Z",
        settledAt: "2026-12-01T00:00:01.000Z",
        durationMs: 1_000,
        delivery: "foreground",
        projectKey: "project",
        status: "completed",
        reviewer: {
          modelId: "test/reviewer",
          requestedThinkingLevel: "max",
          effectiveThinkingLevel: "high",
        },
        tasks: [
          {
            taskId: "state",
            mode: "state",
            profile: null,
            status: "completed",
            durationMs: 1_000,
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
            recovery,
          },
        ],
      },
    });
    const records = [
      completion("exec-declined-inspection", {
        status: "declined",
        attempts: [{ kind: "fresh-inspection", modelId: "other/fallback", outcome: "declined" }],
      }),
      completion("exec-inspection-order", {
        status: "succeeded",
        attempts: [
          { kind: "submission-recovery", modelId: "test/reviewer", outcome: "no-terminal-output" },
          { kind: "fresh-inspection", modelId: "other/fallback", outcome: "submitted" },
        ],
      }),
      completion("exec-status-mismatch", {
        status: "succeeded",
        attempts: [
          { kind: "submission-recovery", modelId: "test/reviewer", outcome: "no-terminal-output" },
        ],
      }),
      completion("exec-unknown-kind", {
        status: "exhausted",
        attempts: [{ kind: "mystery", modelId: "test/reviewer", outcome: "no-terminal-output" }],
      }),
      completion("exec-terminal-not-last", {
        status: "succeeded",
        attempts: [
          { kind: "submission-recovery", modelId: "test/reviewer", outcome: "submitted" },
          { kind: "submission-recovery", modelId: "other/fallback", outcome: "no-terminal-output" },
        ],
      }),
    ];
    writeFileSync(
      join(directory, "session.jsonl"),
      records.map((record) => JSON.stringify(record)).join("\n"),
    );

    const report = readReviewPilotReport({ sessionsDir: directory });
    expect(report.sessions).toEqual({ scanned: 1, withRecords: 0 });
    expect(report.coverage).toMatchObject({ records: 5, invalidRecords: 5 });
    expect(report.tasks.total).toBe(0);
  });
});
