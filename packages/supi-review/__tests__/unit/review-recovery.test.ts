import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runIsolatedChild: vi.fn(),
}));

vi.mock("../../src/tool/review_run/child-session.ts", () => ({
  runIsolatedChild: mocks.runIsolatedChild,
}));

import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { AgentRunContext, AgentRunSessionView } from "@mrclrchtr/supi-agent-runtime/api";
import { ReviewAuditTraceCollector } from "../../src/audit/review-audit.ts";
import { buildReviewPacket } from "../../src/target/packet.ts";
import { normalizeDeclineReason } from "../../src/tool/review_run/recovery.ts";
import { type ReviewerRecoveryObservation, runReviewer } from "../../src/tool/review_run/runner.ts";
import type { ReviewModelSelection, ReviewSnapshot } from "../../src/types.ts";

const snapshot: ReviewSnapshot = {
  repositoryRoot: "/repo",
  requestedTarget: {},
  target: { fromCommit: "a".repeat(40), toCommit: "a".repeat(40), includeUncommittedChanges: true },
  title: "Filesystem changes",
  changes: [{ status: "M", path: "a.ts", additions: 1, deletions: 0 }],
  diffHash: "b".repeat(64),
  stats: { files: 1, additions: 1, deletions: 0 },
};
const originalModel = {
  canonicalId: "provider/original",
  provider: "provider",
  id: "original",
  model: { provider: "provider", id: "original", reasoning: true },
} as ReviewModelSelection;
const recoveryModel = {
  canonicalId: "other/recovery",
  provider: "other",
  id: "recovery",
  model: { provider: "other", id: "recovery", reasoning: true },
} as ReviewModelSelection;
const diagnostics = { lifecycleTrace: { entries: [], droppedCount: 0 }, turns: 2, toolUses: 1 };
const invocation = {
  cwd: "/repo",
  snapshot,
  task: { id: "spec", instructions: "Review.", mode: "change" as const },
  prompt: "exact packet bytes",
  targetDiffPath: "../target.diff",
  packetHash: "c".repeat(64),
  model: originalModel,
};

function view(messages: unknown[]): AgentRunSessionView {
  return {
    cwd: "/repo",
    systemPrompt: "Reviewer protocol",
    model: originalModel.model as never,
    thinkingLevel: "max",
    isStreaming: false,
    messages: messages as never,
    getActiveToolNames: () => ["read", "submit_review"],
    getToolRenderers: () => [],
    getSessionStats: () => ({ tokens: { input: 0, output: 0, total: 0 } }) as never,
    getLastAssistantText: () => undefined,
    subscribe: vi.fn(() => vi.fn()),
  };
}

function inspection(path = "../target.diff", id = "r") {
  return [
    {
      role: "assistant",
      content: [{ type: "toolCall", id, name: "read", arguments: { path } }],
    },
    {
      role: "toolResult",
      toolCallId: id,
      toolName: "read",
      isError: false,
      content: [{ type: "text", text: "+export const value = 2;" }],
    },
  ];
}

function savedContext(messages: readonly unknown[]): AgentRunContext {
  const entries: SessionEntry[] = messages.map((message, index) => ({
    type: "message",
    id: `saved-${index}`,
    parentId: index === 0 ? null : `saved-${index - 1}`,
    timestamp: `2026-01-01T00:00:${String(index).padStart(2, "0")}.000Z`,
    message: message as never,
  }));
  return { entries, leafId: entries.at(-1)?.id ?? null };
}

function submitArgs() {
  return {
    summary: "Stale",
    findings: [],
    criteriaCoverage: { status: "complete" },
  } as never;
}

describe("Reviewer Submission Recovery", () => {
  beforeEach(() => vi.clearAllMocks());

  it("ignores restored target evidence when deciding whether recovery may submit", async () => {
    const historical = [
      { role: "user", content: invocation.prompt },
      ...inspection("../target.diff", "restored-read"),
    ];
    const restored = savedContext(historical);
    let recoveryStep: unknown;
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      recoveryStep = await config.continuation.resolveNext({
        session: view([
          { role: "compactionSummary", summary: "Retained restored history.", tokensBefore: 100 },
          ...historical,
          { role: "user", content: invocation.prompt },
          { role: "assistant", stopReason: "error", content: [] },
        ]),
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });

    await runReviewer({ ...invocation, context: restored });
    expect(recoveryStep).toBeUndefined();
  });

  it("rejects a recovery submission supported only by restored evidence", async () => {
    const historical = [
      { role: "user", content: invocation.prompt },
      ...inspection("../target.diff", "restored-read"),
    ];
    const restored = savedContext(historical);
    const messages = [
      { role: "compactionSummary", summary: "Retained restored history.", tokensBefore: 100 },
      ...historical,
      { role: "user", content: invocation.prompt },
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "submit-current", name: "submit_review" }],
      },
    ];
    let submitResult: unknown;
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      const step = await config.continuation.resolveNext({
        session: view(messages),
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      expect(step?.prompt).toContain("Start a fresh inspection");
      const submit = config.customTools.find(
        (tool: { name: string }) => tool.name === "submit_review",
      );
      if (!submit) throw new Error("Missing submit_review.");
      submitResult = await submit.execute(
        "submit-current",
        submitArgs(),
        undefined,
        undefined,
        undefined as never,
      );
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });

    const result = await runReviewer({ ...invocation, context: restored, recoveryModel });
    expect(submitResult).toMatchObject({
      isError: true,
      terminate: true,
      details: { reason: "missing-target-evidence" },
    });
    expect(result).toMatchObject({
      kind: "failed",
      failureCode: "missing-structured-output",
      failureReason: expect.stringMatching(/Target Evidence/i),
    });
  });

  it("rejects a restored submission call id reused by the current submission", async () => {
    const historical = [
      { role: "user", content: invocation.prompt },
      ...inspection("../target.diff", "restored-read"),
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "submit-current", name: "submit_review" }],
      },
    ];
    const restored = savedContext(historical);
    const messages = [
      { role: "compactionSummary", summary: "Retained restored history.", tokensBefore: 100 },
      ...historical,
      { role: "user", content: invocation.prompt },
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "submit-current", name: "submit_review" }],
      },
    ];
    let submitResult: unknown;
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      await config.continuation.resolveNext({
        session: view(messages),
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      const submit = config.customTools.find(
        (tool: { name: string }) => tool.name === "submit_review",
      );
      if (!submit) throw new Error("Missing submit_review.");
      submitResult = await submit.execute(
        "submit-current",
        submitArgs(),
        undefined,
        undefined,
        undefined as never,
      );
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });

    await runReviewer({ ...invocation, context: restored, recoveryModel });
    expect(submitResult).toMatchObject({
      isError: true,
      details: { reason: "missing-target-evidence" },
    });
  });

  it("accepts current inspection after restored history", async () => {
    const historical = [
      { role: "user", content: invocation.prompt },
      ...inspection("../target.diff", "restored-read"),
    ];
    const restored = savedContext(historical);
    const messages: unknown[] = [
      { role: "compactionSummary", summary: "Retained restored history.", tokensBefore: 100 },
      ...historical,
      { role: "user", content: invocation.prompt },
    ];
    let submitResult: unknown;
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      const step = await config.continuation.resolveNext({
        session: view(messages),
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      expect(step?.prompt).toContain("Start a fresh inspection");
      messages.push(...inspection("../target.diff", "current-read"), {
        role: "assistant",
        content: [{ type: "toolCall", id: "submit-current", name: "submit_review" }],
      });
      const submit = config.customTools.find(
        (tool: { name: string }) => tool.name === "submit_review",
      );
      if (!submit) throw new Error("Missing submit_review.");
      submitResult = await submit.execute(
        "submit-current",
        submitArgs(),
        undefined,
        undefined,
        undefined as never,
      );
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });

    await runReviewer({ ...invocation, context: restored, recoveryModel });
    expect(submitResult).toMatchObject({ details: { summary: "Stale" } });
  });

  it("turns off opted-in codemode for submission recovery and leaves only terminal tools", async () => {
    const authorizedAuxiliaryModels = { classifiers: [], images: [] } as const;
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      config.onSessionCreated?.(view(inspection()));
      const step = await config.continuation.resolveNext({
        session: view(inspection()),
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      expect(step).toMatchObject({
        activeTools: ["submit_review", "decline_review_recovery"],
        thinkingLevel: "low",
      });
      expect(step?.activeTools).toEqual(["submit_review", "decline_review_recovery"]);
      expect(step.model).toBeUndefined();
      config.holder.value = {
        summary: "Recovered",
        findings: [],
        criteriaCoverage: { status: "complete" },
      };
      config.declineHolder.choice = "submitted";
      config.continuation.onTurn({
        turn: 1,
        modelId: originalModel.canonicalId,
        outcome: "settled",
        promptAccepted: true,
      });
      return { kind: "success", value: config.holder.value };
    });

    await expect(
      runReviewer({ ...invocation, reviewerCodemodeEnabled: true, authorizedAuxiliaryModels }),
    ).resolves.toMatchObject({
      kind: "success",
      modelId: originalModel.canonicalId,
      submissionRecovery: {
        status: "succeeded",
        attempts: [{ modelId: originalModel.canonicalId, outcome: "submitted" }],
      },
    });
    const runConfig = mocks.runIsolatedChild.mock.calls[0]?.[0];
    expect(runConfig?.tools).toContain("codemode");
    expect(runConfig?.initialActiveTools).toContain("codemode");
    expect(runConfig?.codemode).toBe(true);
    expect(runConfig?.authorizedAuxiliaryModels).toBe(authorizedAuxiliaryModels);
    expect(runConfig?.initialActiveTools).not.toContain("decline_review_recovery");
  });

  it("uses an explicit cross-provider model once after the original recovery turn", async () => {
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      config.onSessionCreated?.(view(inspection()));
      const first = await config.continuation.resolveNext({
        session: view(inspection()),
        initialFailureCode: "unexpected-runner-failure",
        nextTurn: 1,
      });
      expect(first.model).toBeUndefined();
      config.continuation.onTurn({
        turn: 1,
        modelId: originalModel.canonicalId,
        outcome: "provider-failed",
        promptAccepted: true,
      });
      const second = await config.continuation.resolveNext({
        session: view(inspection()),
        initialFailureCode: "unexpected-runner-failure",
        nextTurn: 2,
        previousTurn: {
          turn: 1,
          modelId: originalModel.canonicalId,
          outcome: "provider-failed",
          promptAccepted: true,
        },
      });
      expect(second.model).toEqual({
        modelId: recoveryModel.canonicalId,
        value: recoveryModel.model,
      });
      config.holder.value = {
        summary: "Recovered",
        findings: [],
        criteriaCoverage: { status: "complete" },
      };
      config.declineHolder.choice = "submitted";
      config.continuation.onTurn({
        turn: 2,
        modelId: recoveryModel.canonicalId,
        outcome: "settled",
        promptAccepted: true,
      });
      return { kind: "success", value: config.holder.value, usage: usage(5) };
    });

    await expect(runReviewer({ ...invocation, recoveryModel })).resolves.toMatchObject({
      kind: "success",
      modelId: originalModel.canonicalId,
      submissionRecovery: {
        status: "succeeded",
        attempts: [
          { modelId: originalModel.canonicalId, outcome: "provider-failed" },
          { modelId: recoveryModel.canonicalId, outcome: "submitted" },
        ],
      },
    });
    expect(mocks.runIsolatedChild.mock.calls[0]?.[0].authorizedContinuationModels).toEqual([
      recoveryModel.model,
    ]);
  });

  it("does not give the original model a second recovery turn", async () => {
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      const retained = view(inspection());
      await config.continuation.resolveNext({
        session: retained,
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      const next = await config.continuation.resolveNext({
        session: retained,
        initialFailureCode: "missing-completion",
        nextTurn: 2,
      });
      expect(next).toBeUndefined();
      config.continuation.onTurn({
        turn: 1,
        modelId: originalModel.canonicalId,
        outcome: "settled",
        promptAccepted: true,
      });
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });

    await runReviewer({ ...invocation, recoveryModel: originalModel });
  });

  it("stops the chain after a decline even when a recovery model is configured", async () => {
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      const retained = view(inspection());
      await config.continuation.resolveNext({
        session: retained,
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      config.declineHolder.choice = "declined";
      config.declineHolder.reason = "retained history is insufficient";
      const next = await config.continuation.resolveNext({
        session: retained,
        initialFailureCode: "missing-completion",
        nextTurn: 2,
      });
      expect(next).toBeUndefined();
      config.continuation.onTurn({
        turn: 1,
        modelId: originalModel.canonicalId,
        outcome: "settled",
        promptAccepted: true,
      });
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });

    await expect(runReviewer({ ...invocation, recoveryModel })).resolves.toMatchObject({
      kind: "failed",
      submissionRecovery: { status: "declined", attempts: [{ outcome: "declined" }] },
    });
  });

  it("redacts and bounds a decline while retaining the original failure", async () => {
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      config.onSessionCreated?.(view(inspection()));
      await config.continuation.resolveNext({
        session: view(inspection()),
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      config.declineHolder.choice = "declined";
      config.declineHolder.reason = `  Cannot\u0000 use token=secret-value ${"x".repeat(2_100)}  `;
      config.continuation.onTurn({
        turn: 1,
        modelId: originalModel.canonicalId,
        outcome: "settled",
        promptAccepted: true,
      });
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });

    const result = await runReviewer(invocation);
    expect(result).toMatchObject({
      kind: "failed",
      failureCode: "missing-structured-output",
      submissionRecovery: {
        status: "declined",
        attempts: [{ modelId: originalModel.canonicalId, outcome: "declined" }],
      },
    });
    if (!("submissionRecovery" in result) || !result.submissionRecovery) return;
    expect(result.submissionRecovery.declineReason?.length).toBeLessThanOrEqual(2_000);
    expect(result.submissionRecovery.declineReason).toContain("token=[REDACTED]");
    expect(result.submissionRecovery.declineReason).not.toContain("secret-value");
  });

  it("keeps decline reasons single-line and redacts secrets even with terminal controls", () => {
    const marker = "[REDACTED]";
    const result = normalizeDeclineReason(
      'to\u001b[0mken: colon-value\n{"password":"json-value"} \u202eBearer bearer-value',
    );

    expect(result).not.toMatch(/[\n\p{Bidi_Control}]/u);

    expect(result).toContain(`token: ${marker}`);
    expect(result).toContain(`"password":"${marker}"`);
    expect(result).toContain(`Bearer ${marker}`);
    expect(result).not.toContain("colon-value");
    expect(result).not.toContain("json-value");
    expect(result).not.toContain("bearer-value");
  });

  it("omits recovery provenance when cancellation wins after step selection", async () => {
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      await config.continuation.resolveNext({
        session: view(inspection()),
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      config.holder.value = {
        summary: "Late",
        findings: [],
        criteriaCoverage: { status: "complete" },
      };
      return { kind: "canceled", diagnostics };
    });

    await expect(runReviewer(invocation)).resolves.not.toHaveProperty("submissionRecovery");
  });

  it("reports a selected recovery step to the pilot when cancellation wins before execution", async () => {
    const observation: ReviewerRecoveryObservation = {};
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      const step = await config.continuation.resolveNext({
        session: view(inspection()),
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      expect(step).toBeDefined();
      return { kind: "canceled", diagnostics };
    });

    const result = await runReviewer(invocation, observation);

    expect(result).not.toHaveProperty("submissionRecovery");
    expect(observation.recovery).toEqual({
      status: "exhausted",
      attempts: [
        {
          kind: "submission-recovery",
          modelId: originalModel.canonicalId,
          outcome: "no-terminal-output",
        },
      ],
    });
  });

  it.each([
    ["change", "CLAUDE.md"],
    ["change", "other.md"],
    ["state", "CLAUDE.md"],
    ["state", "other.md"],
  ] as const)("counts an embedded file only when it is the target (%s, %s)", async (mode, path) => {
    const task = { ...invocation.task, mode };
    const target = { ...snapshot, changes: [{ path, status: "A", additions: 1, deletions: 0 }] };
    const packet = buildReviewPacket(
      target,
      { tasks: [task] },
      { paths: [path] },
      task,
      originalModel,
      {
        dependencyBootstrapRan: false,
        instructionFiles: {
          root: {
            path: "CLAUDE.md",
            content: "Use English.",
            lines: 1,
            bytes: 12,
            sha256: "d".repeat(64),
          },
          indexed: [],
          deleted: [],
        },
      },
    );
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      const session = view([
        { role: "user", content: [{ type: "text", text: config.prompt }] },
        { role: "assistant", stopReason: "error", content: [] },
      ]);
      const step = await config.continuation.resolveNext({
        session,
        initialFailureCode: "unexpected-runner-failure",
        nextTurn: 1,
      });
      expect(step?.activeTools).toEqual(
        path === "CLAUDE.md" ? ["submit_review", "decline_review_recovery"] : undefined,
      );
      return { kind: "failed", failureCode: "unexpected-runner-failure", diagnostics };
    });
    await runReviewer({ ...invocation, ...packet, task, snapshot: target });
  });

  it.each([
    ["git diff HEAD -- a.ts", "@@ -1 +1 @@\n-old\n+new", true],
    ["git diff HEAD", "--- a/a.ts\n+++ b/a.ts", false],
    ["git diff HEAD --stat", " a.ts | 1 +", false],
  ] as const)(
    "checks the returned patch before recovering from %s",
    async (command, text, eligible) => {
      mocks.runIsolatedChild.mockImplementation(async (config) => {
        const session = view([
          {
            role: "assistant",
            content: [{ type: "toolCall", id: "b", name: "bash", arguments: { command } }],
          },
          {
            role: "toolResult",
            toolCallId: "b",
            toolName: "bash",
            isError: false,
            content: [{ type: "text", text }],
          },
        ]);
        const step = await config.continuation.resolveNext({
          session,
          initialFailureCode: "unexpected-runner-failure",
          nextTurn: 1,
        });
        expect(Boolean(step)).toBe(eligible);
        return { kind: "failed", failureCode: "unexpected-runner-failure", diagnostics };
      });
      await runReviewer(invocation);
    },
  );

  it("never starts fresh inspection to rescue a guarded submission without evidence", async () => {
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      config.declineHolder.guardTrigger = "text_after_submission";
      const step = await config.continuation.resolveNext({
        session: view([]),
        initialFailureCode: "missing-completion",
        nextTurn: 1,
      });
      expect(step).toBeUndefined();
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });
    await expect(runReviewer({ ...invocation, recoveryModel })).resolves.toMatchObject({
      submissionRecovery: {
        guardTrigger: "text_after_submission",
        status: "not-started",
        attempts: [],
      },
    });
  });

  it("preserves guarded attempts and the pending model when a deadline interrupts recovery", async () => {
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      config.declineHolder.guardTrigger = "duplicate_submission";
      const request = { session: view(inspection()), initialFailureCode: "missing-completion" };
      await config.continuation.resolveNext({ ...request, nextTurn: 1 });
      config.continuation.onTurn({
        turn: 1,
        modelId: originalModel.canonicalId,
        outcome: "provider-failed",
        promptAccepted: true,
      });
      await config.continuation.resolveNext({ ...request, nextTurn: 2 });
      return { kind: "timeout", timeoutMs: 1000, diagnostics };
    });
    await expect(
      runReviewer({ ...invocation, recoveryModel, submissionRecoveryEnabled: false }),
    ).resolves.toMatchObject({
      kind: "timeout",
      modelId: originalModel.canonicalId,
      submissionRecovery: {
        status: "interrupted",
        guardTrigger: "duplicate_submission",
        pendingModelId: recoveryModel.canonicalId,
        attempts: [{ modelId: originalModel.canonicalId, outcome: "provider-failed" }],
      },
    });
  });

  it("does not recover after an early failure with no resolved fallback", async () => {
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      config.onSessionCreated?.(view([{ role: "user", content: "packet" }]));
      const step = await config.continuation.resolveNext({
        session: view([
          ...inspection("CLAUDE.md"),
          ...inspection().map((message) =>
            message.role === "toolResult" ? { ...message, isError: true } : message,
          ),
          { role: "assistant", stopReason: "error", content: [] },
        ]),
        initialFailureCode: "unexpected-runner-failure",
        nextTurn: 1,
      });
      expect(step).toBeUndefined();
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });

    await expect(
      runReviewer({ ...invocation, recoveryModelId: "unavailable/model" }),
    ).resolves.not.toHaveProperty("submissionRecovery");
  });

  it("adds recovery and model-switch host markers to one audit trace", async () => {
    const trace = new ReviewAuditTraceCollector(() => 10);
    trace.markRecovery({ type: "recovery_turn_start", modelId: originalModel.canonicalId });
    trace.markRecovery({ type: "model_switch_succeeded", modelId: recoveryModel.canonicalId });
    trace.markRecovery({
      type: "recovery_turn_end",
      modelId: recoveryModel.canonicalId,
      outcome: "settled",
    });

    expect(trace.snapshot(view([])).trace.timeline).toEqual([
      { atMs: 0, type: "recovery_turn_start", modelId: originalModel.canonicalId },
      { atMs: 0, type: "model_switch_succeeded", modelId: recoveryModel.canonicalId },
      {
        atMs: 0,
        type: "recovery_turn_end",
        modelId: recoveryModel.canonicalId,
        outcome: "settled",
      },
    ]);
  });

  it("reports an interrupted fresh inspection to the pilot on timeout", async () => {
    const observation: ReviewerRecoveryObservation = {};
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      const step = await config.continuation.resolveNext({
        session: view([]),
        initialFailureCode: "unexpected-runner-failure",
        nextTurn: 1,
      });
      expect(step?.model?.modelId).toBe(recoveryModel.canonicalId);
      config.continuation.onEvent({
        type: "turn-start",
        turn: 1,
        modelId: recoveryModel.canonicalId,
      });
      return { kind: "timeout", timeoutMs: 50, diagnostics };
    });

    const result = await runReviewer({ ...invocation, recoveryModel }, observation);

    expect(result).toMatchObject({ kind: "timeout", timeoutMs: 50 });
    expect(result).not.toHaveProperty("submissionRecovery");
    expect(observation.recovery).toEqual({
      status: "exhausted",
      attempts: [
        {
          kind: "fresh-inspection",
          modelId: recoveryModel.canonicalId,
          outcome: "no-terminal-output",
        },
      ],
    });
  });

  it("reports exhausted recovery and exact per-turn usage deltas", async () => {
    const firstUsage = usage(2);
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      config.onSessionCreated?.(view(inspection()));
      await config.continuation.resolveNext({
        session: view(inspection()),
        initialFailureCode: "unexpected-runner-failure",
        nextTurn: 1,
      });
      config.continuation.onTurn({
        turn: 1,
        modelId: originalModel.canonicalId,
        outcome: "settled",
        promptAccepted: true,
        usage: firstUsage,
      });
      config.continuation.onTurn({
        turn: 2,
        modelId: recoveryModel.canonicalId,
        outcome: "model-switch-failed",
        promptAccepted: false,
      });
      return {
        kind: "failed",
        failureCode: "unexpected-runner-failure",
        diagnostics,
        usage: usage(9),
      };
    });

    await expect(runReviewer({ ...invocation, recoveryModel })).resolves.toMatchObject({
      kind: "failed",
      usage: usage(9),
      submissionRecovery: {
        status: "exhausted",
        attempts: [
          {
            modelId: originalModel.canonicalId,
            outcome: "no-terminal-output",
            usage: firstUsage,
          },
          { modelId: recoveryModel.canonicalId, outcome: "model-switch-failed" },
        ],
      },
    });
  });
});

function usage(value: number) {
  return {
    input: value,
    output: value,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: value * 2,
    cost: { input: value, output: value, cacheRead: 0, cacheWrite: 0, total: value * 2 },
  };
}
