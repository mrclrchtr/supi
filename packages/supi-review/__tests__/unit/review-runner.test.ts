import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runIsolatedChild: vi.fn(),
}));

vi.mock("../../src/tool/review_run/child-session.ts", () => ({
  runIsolatedChild: mocks.runIsolatedChild,
}));

import type {
  AgentRunContext,
  AgentRunRegistry,
  AgentRunSessionView,
} from "@mrclrchtr/supi-agent-runtime/api";
import { runReviewer } from "../../src/tool/review_run/runner.ts";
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
const model = { canonicalId: "provider/model", model: {} } as ReviewModelSelection;
const diagnostics = { lifecycleTrace: { entries: [], droppedCount: 0 }, turns: 0, toolUses: 0 };

function createView(
  activeTools = [
    "read",
    "bash",
    "grep",
    "find",
    "ls",
    "code_resolve",
    "code_inspect",
    "code_orientation",
    "code_graph",
    "code_find",
    "code_health",
    "submit_review",
  ],
): AgentRunSessionView {
  return {
    cwd: "/repo",
    systemPrompt: "Reviewer protocol",
    model: undefined,
    thinkingLevel: "off",
    isStreaming: false,
    messages: [
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "private" },
          { type: "text", text: "visible" },
        ],
      },
    ],
    getActiveToolNames: () => [...activeTools],
    getToolRenderers: () => [],
    getSessionStats: () => ({ tokens: { input: 1, output: 2, total: 3 } }) as never,
    getLastAssistantText: () => "visible",
    subscribe: vi.fn(() => vi.fn()),
  };
}

describe("runReviewer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runIsolatedChild.mockResolvedValue({
      kind: "failed",
      failureCode: "session-creation-failed",
    });
  });

  const invocation = {
    cwd: "/repo",
    snapshot,
    task: { id: "spec", instructions: "Review.", mode: "change" as const },
    prompt: "exact packet bytes",
    packetHash: "c".repeat(64),
    model,
  };

  it("separates timeouts before execution from rejected submissions without logging arguments", async ({
    onTestFinished,
  }) => {
    vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
    configureDebugRegistry({ enabled: true });
    onTestFinished(() => {
      vi.unstubAllEnvs();
      resetDebugRegistry();
    });
    for (const execute of [false, true]) {
      mocks.runIsolatedChild.mockImplementationOnce(async (config) => {
        config.onSessionCreated?.(createView());
        if (execute)
          await expect(
            config.customTools[0].execute("call", { summary: "private" }),
          ).rejects.toThrow();
        return { kind: "timeout", timeoutMs: 100, diagnostics };
      });
      await runReviewer({
        ...invocation,
        runKey: execute ? "rejected" : "pending",
        model: {
          ...model,
          model: { ...model.model, provider: "opencode-go", api: "openai-completions" },
        },
      });
    }
    const { events } = getDebugEvents({ source: "supi-review", category: "review-submission" });
    expect(events.map((e) => e.data)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          runKey: "pending",
          outcome: "timeout",
          executions: 0,
          terminal: "none",
        }),
        expect.objectContaining({
          runKey: "rejected",
          outcome: "timeout",
          executions: 1,
          terminal: "none",
        }),
      ]),
    );
    expect(JSON.stringify(events)).not.toContain("private");
  });

  it("passes the caller's inspection rules to the isolated reviewer", async () => {
    const inspectionConfig = { instructionFileNames: ["RULES.md"], exclude: ["generated/"] };
    await runReviewer({ ...invocation, inspectionConfig });
    expect(mocks.runIsolatedChild).toHaveBeenCalledWith(
      expect.objectContaining({ headlessInspection: true, inspectionConfig }),
    );
  });

  it("delivers bounded inspection guidance without treating caller navigation as coverage evidence", async () => {
    await runReviewer(invocation);

    const protocol = mocks.runIsolatedChild.mock.calls[0]?.[0].protocolPrompt;
    expect(protocol).toMatch(/change reviews.*inventory.*diffs/i);
    expect(protocol).toMatch(/large changes.*bounded groups/i);
    expect(protocol).toMatch(/unchanged surrounding code, callers, and dependency source/i);
    expect(protocol).toMatch(/avoid rereading evidence.*specific question/i);
    expect(protocol).toMatch(/navigation hints, not proof of coverage/i);
    expect(protocol).toMatch(/reported checks.*caller claims.*not independently verified/i);
    expect(protocol).toMatch(/old test claims.*not.*current Target Evidence/i);
    expect(protocol).toMatch(/revision.*pending or unchecked/i);
    expect(protocol).toContain("Do not run tests, builds, linters");
    // Providers may name the parent worktree as the cwd; the protocol names the workspace explicitly.
    expect(mocks.runIsolatedChild.mock.calls[0]?.[0].roundPrompt).toContain(
      "frozen Review Workspace at /repo. This overrides any other working directory",
    );
  });

  it("restores prior reviewer context and returns captured reviewer context", async () => {
    const restored: AgentRunContext = {
      entries: [
        {
          type: "message",
          id: "prior",
          parentId: null,
          timestamp: "2026-01-01T00:00:00.000Z",
          message: { role: "user", content: "prior packet", timestamp: 1 },
        },
      ],
      leafId: "prior",
    };
    mocks.runIsolatedChild.mockResolvedValueOnce({
      kind: "success",
      value: { summary: "Done", findings: [], criteriaCoverage: { status: "complete" } },
      context: restored,
    });

    await expect(
      runReviewer({ ...invocation, context: restored, captureContext: true }),
    ).resolves.toMatchObject({
      kind: "success",
      context: restored,
    });
    expect(mocks.runIsolatedChild).toHaveBeenCalledWith(
      expect.objectContaining({ context: restored, captureContext: true }),
    );
    expect(mocks.runIsolatedChild.mock.calls[0]?.[0].roundPrompt).toMatch(
      /This is a Review Follow-up[\s\S]*test claims in the restored history or shared context[\s\S]*not current Target Evidence/i,
    );
  });

  it("sends caller-owned target and finding data to the shared registry", async () => {
    const setDisplayResult = vi.fn();
    const registry = { setDisplayResult } as unknown as AgentRunRegistry;
    const submission = {
      summary: "Found one issue.",
      findings: [
        {
          title: "Unsafe path handling",
          description: "The path is not validated.",
          blocksAcceptance: true,
          impact: "high" as const,
          effort: "small" as const,
          confidence: 0.99,
        },
      ],
      criteriaCoverage: { status: "complete" as const },
    };
    mocks.runIsolatedChild.mockImplementationOnce(async (config) => {
      const outcome = { kind: "success" as const, value: submission };
      const displayResult = config.displayResult?.(outcome);
      if (displayResult)
        config.registry?.setDisplayResult(config.runDisplay?.runKey ?? "", displayResult);
      return outcome;
    });

    await runReviewer({ ...invocation, registry });

    const runDisplay = mocks.runIsolatedChild.mock.calls[0]?.[0].runDisplay;
    expect(runDisplay).toMatchObject({ display: { target: "Filesystem changes" } });
    expect(setDisplayResult).toHaveBeenCalledWith(runDisplay?.runKey, {
      finalText: "Found one issue.",
      display: {
        target: "Filesystem changes",
        verdict: "issues",
        findingCount: 1,
        blockingFindingCount: 1,
      },
    });
  });

  it("sends reviewer failure codes to the shared registry", async () => {
    const setDisplayResult = vi.fn();
    const registry = { setDisplayResult } as unknown as AgentRunRegistry;
    mocks.runIsolatedChild.mockImplementationOnce(async (config) => {
      const outcome = { kind: "failed" as const, failureCode: "prompt-rejected" };
      const displayResult = config.displayResult?.(outcome);
      if (displayResult) {
        config.registry?.setDisplayResult(config.runDisplay?.runKey ?? "", displayResult);
      }
      return outcome;
    });

    await runReviewer({ ...invocation, registry });

    const runDisplay = mocks.runIsolatedChild.mock.calls[0]?.[0].runDisplay;
    expect(setDisplayResult).toHaveBeenCalledWith(runDisplay?.runKey, {
      failureCode: "prompt-rejected",
    });
  });

  it("forwards runtime progress to the review adapter", async () => {
    const onProgress = vi.fn();
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      config.onProgress?.({ turns: 1, toolUses: 0, toolErrors: 1 });
      return { kind: "failed", failureCode: "session-creation-failed" };
    });

    await runReviewer({ ...invocation, onProgress });

    expect(onProgress).toHaveBeenCalledWith({ turns: 1, toolUses: 0, toolErrors: 1 });
  });

  it.each(["full", "verification"])(
    "persists an opted-in %s replay without provider thinking",
    async (assessment) => {
      const create = vi.fn().mockResolvedValue({
        artifactId: "review-audit-11111111-1111-1111-1111-111111111111",
        expiresAt: "2026-01-08T00:00:00.000Z",
      });
      const view = createView();
      mocks.runIsolatedChild.mockImplementation(async (config) => {
        const cleanup = config.onSessionCreated?.(view);
        cleanup?.();
        return {
          kind: "success",
          value: {
            summary: "Done",
            findings: [],
            criteriaCoverage: { status: "complete" },
            ...(assessment === "verification"
              ? {
                  assessment,
                  outcome: "full_review_required",
                  coverage: { status: "unbounded", reason: "private" },
                  findingCounts: { total: 0, blocking: 0 },
                }
              : {}),
          },
        };
      });

      const result = await runReviewer({
        ...invocation,
        audit: {
          store: { create } as never,
          workspaceReceipt: {
            status: "verified",
            fromCommit: "a".repeat(40),
            toCommit: "a".repeat(40),
            includeUncommittedChanges: true,
            expectedWorkspaceHead: "a".repeat(40),
            observedWorkspaceHead: "a".repeat(40),
            expectedDiffHash: "b".repeat(64),
            observedDiffHash: "b".repeat(64),
            changedPathCount: 1,
          },
        },
      });

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          packet: "exact packet bytes",
          packetHash: "c".repeat(64),
          thinkingLevel: "off",
          requestedThinkingLevel: "max",
        }),
      );
      expect(JSON.stringify(create.mock.calls[0]?.[0])).not.toContain("private");
      expect(create.mock.calls[0]?.[0].messages).toEqual([
        { role: "assistant", content: [{ type: "text", text: "visible" }] },
      ]);
      if (assessment === "verification") {
        expect(create.mock.calls[0]?.[0].outcome).toEqual({
          kind: "success",
          verificationOutcome: "full_review_required",
        });
        const config = mocks.runIsolatedChild.mock.calls[0]?.[0];
        const display = config.displayResult(result).display;
        expect(display.outcome).toMatch(/partial verification.*full review required/i);
        expect(display).not.toHaveProperty("verdict");
        expect(JSON.stringify(display)).not.toContain("private");
      }
      expect(result.audit?.artifactId).toMatch(/^review-audit-/);
    },
  );

  it("wires the review tool allowlist and isolated prompt through the runtime adapter", async () => {
    await runReviewer({
      ...invocation,
      authorizedAuxiliaryModels: { classifiers: [], images: [] },
    });

    expect(mocks.runIsolatedChild).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "exact packet bytes",
        timeoutMs: undefined,
        thinkingLevel: "off",
        tools: [
          "read",
          "bash",
          "grep",
          "find",
          "ls",
          "code_resolve",
          "code_inspect",
          "code_orientation",
          "code_graph",
          "code_find",
          "code_health",
          "submit_review",
          "decline_review_recovery",
        ],
        initialActiveTools: [
          "read",
          "bash",
          "grep",
          "find",
          "ls",
          "code_resolve",
          "code_inspect",
          "code_orientation",
          "code_graph",
          "code_find",
          "code_health",
          "submit_review",
        ],
        codemode: false,
      }),
    );
    expect(mocks.runIsolatedChild.mock.calls[0]?.[0]).not.toHaveProperty(
      "authorizedAuxiliaryModels",
    );
    expect(mocks.runIsolatedChild.mock.calls[0]?.[0]).not.toHaveProperty("captureContext");
  });

  it("reports a missing opted-in codemode capability without turning it into a finding", async () => {
    mocks.runIsolatedChild.mockImplementation(async (config) => {
      config.onSessionCreated?.(createView());
      return { kind: "failed", failureCode: "missing-structured-output", diagnostics };
    });

    const result = await runReviewer({ ...invocation, reviewerCodemodeEnabled: true });

    expect(result).toMatchObject({
      kind: "failed",
      reviewerExtensionSetStatus: "degraded",
      capabilityWarnings: [{ message: expect.stringContaining("codemode unavailable") }],
    });
  });

  it("adds codemode and the invocation snapshot only to opted-in Reviewer investigation", async () => {
    const authorizedAuxiliaryModels = { classifiers: [], images: [] } as const;
    await runReviewer({
      ...invocation,
      reviewerCodemodeEnabled: true,
      authorizedAuxiliaryModels,
    });

    expect(mocks.runIsolatedChild).toHaveBeenCalledWith(
      expect.objectContaining({
        codemode: true,
        authorizedAuxiliaryModels,
        tools: expect.arrayContaining(["grep", "find", "ls", "codemode", "submit_review"]),
        initialActiveTools: expect.arrayContaining([
          "grep",
          "find",
          "ls",
          "codemode",
          "submit_review",
        ]),
        protocolPrompt: expect.stringContaining("codemode"),
      }),
    );
    expect(mocks.runIsolatedChild.mock.calls[0]?.[0].initialActiveTools).not.toContain(
      "decline_review_recovery",
    );
  });

  it("adds Reviewer Web Access tools to investigation only and states their supporting role", async () => {
    const reviewerWebTools = {
      toolNames: ["web_fetch_md", "web_docs_fetch"] as const,
      createFactory: () => () => {},
    };
    await runReviewer({ ...invocation, reviewerCodemodeEnabled: true, reviewerWebTools });

    const config = mocks.runIsolatedChild.mock.calls[0]?.[0];
    expect(config).toMatchObject({ webTools: reviewerWebTools });
    expect(config?.initialActiveTools).toEqual(
      expect.arrayContaining(["web_fetch_md", "web_docs_fetch"]),
    );
    expect(config?.protocolPrompt).toContain("never Target Evidence");
    expect(config?.protocolPrompt).toContain(
      "or supporting web research through web_fetch_md, web_docs_fetch",
    );
    expect(config?.continuation).toBeDefined();
  });

  it("maps each runtime outcome into a reviewer result carrying modelId", async () => {
    mocks.runIsolatedChild.mockImplementationOnce(async (config) => {
      config.onSessionCreated?.(createView());
      return {
        kind: "success",
        value: { summary: "Done", findings: [], criteriaCoverage: { status: "complete" } },
      };
    });
    await expect(runReviewer(invocation)).resolves.toEqual({
      kind: "success",
      value: { summary: "Done", findings: [], criteriaCoverage: { status: "complete" } },
      modelId: model.canonicalId,
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "off",
      reviewerExtensionSetStatus: "active",
    });

    mocks.runIsolatedChild.mockImplementationOnce(async (config) => {
      config.onSessionCreated?.(createView());
      return { kind: "timeout", timeoutMs: 1234, diagnostics };
    });
    await expect(runReviewer(invocation)).resolves.toEqual({
      kind: "timeout",
      timeoutMs: 1234,
      resumeUnavailable: expect.stringMatching(/trusted project/i),
      diagnostics,
      modelId: model.canonicalId,
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "off",
      reviewerExtensionSetStatus: "active",
    });

    mocks.runIsolatedChild.mockResolvedValueOnce({
      kind: "failed",
      failureCode: "session-creation-failed",
    });
    await expect(runReviewer(invocation)).resolves.toEqual({
      kind: "failed",
      failureCode: "session-creation-failed",
      modelId: model.canonicalId,
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "off",
      reviewerExtensionSetStatus: "unobserved",
    });
  });
});
