import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "@earendil-works/pi-coding-agent";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runReview: vi.fn(),
  resolveAgentReviewModel: vi.fn(),
  resolveRecoveryReviewModel: vi.fn(),
  loadReviewConfig: vi.fn(),
  ignoredProjectKeys: [] as string[],
}));
vi.mock("../../src/config.ts", async (importOriginal) => ({
  formatIgnoredReviewSettingsNote: (await importOriginal<typeof import("../../src/config.ts")>())
    .formatIgnoredReviewSettingsNote,
  resolveReviewConfig: () => ({
    config: mocks.loadReviewConfig(),
    ignoredProjectKeys: mocks.ignoredProjectKeys,
  }),
}));
vi.mock("../../src/model.ts", () => ({
  CURRENT_SESSION_REVIEW_MODEL: "current",
  resolveAgentReviewModel: mocks.resolveAgentReviewModel,
  resolveRecoveryReviewModel: mocks.resolveRecoveryReviewModel,
}));
vi.mock("../../src/tool/review_run/workflow.ts", () => ({
  prepareReview: async (request: RunReviewInput) => {
    const outcome = await mocks.runReview(request);
    if (outcome.kind !== "completed") return outcome;
    return { kind: "prepared", review: { request, review: request.review, outcome } };
  },
  reviewBatchDetails: () => details,
  executePreparedReview: async (
    { outcome }: { outcome: { details: ReviewBatchDetails } },
    control: { batch: { onTaskResult: (task: ReviewBatchDetails["results"][number]) => void } },
  ) => {
    for (const result of outcome.details.results) control.batch.onTaskResult(result);
    return outcome;
  },
}));

import { createPiMock, getTool, makeCtx } from "@mrclrchtr/supi-test-utils";
import { registerReviewBatchOwner } from "../../src/background/owner.ts";
import type { ReviewIndicator } from "../../src/indicator/review-indicator.ts";
import { registerReviewRunTool } from "../../src/tool/review_run/register.ts";
import type { RunReviewInput } from "../../src/tool/review_run/workflow.ts";
import type {
  ReviewBatchDetails,
  ReviewModelSelection,
  ReviewReportReference,
} from "../../src/types.ts";

function reviewContext() {
  return { ...makeCtx(), modelRegistry: {} as never };
}

async function reviewPi(indicator?: ReviewIndicator) {
  const pi = createPiMock();
  const batchOwner = registerReviewBatchOwner(pi);
  await pi.emit("session_start", { type: "session_start", reason: "startup" }, reviewContext());
  registerReviewRunTool(pi, { batchOwner, indicator });
  return pi;
}

const details: ReviewBatchDetails = {
  kind: "review-batch",
  snapshot: {
    requestedTarget: {},
    target: {
      fromCommit: "a".repeat(40),
      toCommit: "a".repeat(40),
      includeUncommittedChanges: true,
    },
    title: "Filesystem changes",
    changes: [{ status: "M", path: "a.ts", additions: 1, deletions: 0 }],
    diffHash: "b".repeat(64),
    stats: { files: 1, additions: 1, deletions: 0 },
  },
  review: { tasks: [{ id: "spec", instructions: "Review.", mode: "change" }] },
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
  results: [
    {
      status: "completed",
      taskId: "spec",
      mode: "change",
      modelId: "provider/model",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "max",
      packetHash: "c".repeat(64),
      verdict: "pass",
      findingCounts: {
        total: 0,
        blocking: 0,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 0 },
      },
      summary: "No issues.",
      findings: [],
      criteriaCoverage: { status: "complete" },
    },
  ],
};

function withReviewCapture<T>(request: RunReviewInput, outcome: T): T {
  const capture = request.capture;
  if (!capture) return outcome;
  const taskIds = request.review.tasks.map((task) => task.id);
  capture.prepared = {
    repositoryRoot: "/repo",
    requestedTarget: request.target,
    snapshot: {
      target: details.snapshot.target,
      diffHash: details.snapshot.diffHash,
      matchesCommit: true,
    },
    criteriaDigests: new Map(taskIds.map((id) => [id, "d".repeat(64)])),
    criteriaIdentities: new Map(
      taskIds.map((id) => [
        id,
        { packaged: [], files: [], instructionFiles: { indexed: [], deleted: [] } },
      ]),
    ),
  };
  capture.taskContexts = new Map(
    taskIds.map((id) => [
      id,
      {
        entries: [
          {
            type: "message" as const,
            id: `entry-${id}`,
            parentId: null,
            timestamp: "2026-01-01T00:00:00.000Z",
            message: { role: "user" as const, content: "Reviewed.", timestamp: 1 },
          },
        ],
        leafId: `entry-${id}`,
      },
    ]),
  );
  return outcome;
}

describe("agent review tool usage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ignoredProjectKeys = [];
    mocks.loadReviewConfig.mockReturnValue({
      agentModel: "provider/model",
      reviewerCodemodeEnabled: false,
      reviewerThinkingLevel: "high",
      recoveryModel: "disabled",
      auditEnabled: false,
      bootstrapCommand: "",
      postReviewPolicy: "ask",
    });
    mocks.resolveAgentReviewModel.mockReturnValue({
      canonicalId: "provider/model",
      model: {},
    } as ReviewModelSelection);
    mocks.runReview.mockImplementation(async (request: RunReviewInput) =>
      withReviewCapture(request, { kind: "completed", details }),
    );
  });

  it("keeps the sanitized workspace failure while attaching the startup error as cause", async () => {
    const startupError = new Error("fatal: could not add worktree");
    mocks.runReview.mockResolvedValueOnce({
      kind: "invalid",
      reason: "Could not create the Review Workspace.",
      cause: startupError,
    });
    const pi = await reviewPi();

    const error = await getTool(pi, "review_run")
      .execute(
        "call",
        { mode: "foreground", tasks: [{ id: "spec", instructions: "Review.", mode: "change" }] },
        undefined,
        undefined,
        reviewContext(),
      )
      .then(
        () => undefined,
        (failure: unknown) => failure,
      );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Could not create the Review Workspace.");
    expect((error as Error).cause).toBe(startupError);
  });

  it.each([false, true])(
    "starts the foreground indicator only with UI (hasUI: %s)",
    async (hasUI) => {
      const startForeground = vi.fn(() => ({ update: vi.fn(), end: vi.fn() }));
      const pi = await reviewPi({
        startForeground,
        trackBackground: vi.fn(),
        refresh: vi.fn(),
        setEnabled: vi.fn(),
      });
      const ctx = { ...reviewContext(), hasUI };

      await getTool(pi, "review_run").execute(
        "call",
        { mode: "foreground", tasks: [{ id: "spec", instructions: "Review.", mode: "change" }] },
        undefined,
        undefined,
        ctx,
      );

      if (hasUI) expect(startForeground).toHaveBeenCalledWith(ctx, 1);
      else expect(startForeground).not.toHaveBeenCalled();
    },
  );

  it("loads the auxiliary catalogue when opening Reviewers with codemode enabled", async () => {
    mocks.loadReviewConfig.mockReturnValue({
      agentModel: "provider/model",
      reviewerCodemodeEnabled: true,
      reviewerThinkingLevel: "high",
      recoveryModel: "disabled",
      auditEnabled: false,
      bootstrapCommand: "",
      postReviewPolicy: "ask",
    });
    const pi = await reviewPi();
    const ctx = reviewContext();
    const getAvailableOfType = vi.fn().mockResolvedValue([]);
    Object.assign(ctx.modelRegistry, { getAvailableOfType });
    await getTool(pi, "review_run").execute(
      "call",
      { mode: "foreground", tasks: [{ id: "spec", instructions: "Review.", mode: "change" }] },
      undefined,
      undefined,
      ctx,
    );
    const request: RunReviewInput = mocks.runReview.mock.calls[0][0];
    await request.reviewers.open();
    expect(getAvailableOfType).toHaveBeenCalledWith("classifier");
  });

  it("tells the Agent which project settings an untrusted project could not set", async () => {
    mocks.ignoredProjectKeys = ["bootstrapCommand", "reviewerWebEnabled"];
    const pi = await reviewPi();

    const output = (await getTool(pi, "review_run").execute(
      "call",
      { mode: "foreground", tasks: [{ id: "spec", instructions: "Review.", mode: "change" }] },
      undefined,
      undefined,
      reviewContext(),
    )) as { content: Array<{ text: string }> };

    expect(output.content.at(-1)?.text).toMatch(
      /not trusted: review\.bootstrapCommand, review\.reviewerWebEnabled\./,
    );
  });

  it("passes the flat target and task mode into the Review workflow", async () => {
    const pi = await reviewPi();
    await getTool(pi, "review_run").execute(
      "call",
      {
        mode: "foreground",
        target: {},
        paths: ["src/a.ts"],
        tasks: [{ id: "spec", instructions: "Review.", mode: "change" }],
      },
      undefined,
      undefined,
      reviewContext(),
    );

    expect(mocks.runReview).toHaveBeenCalledWith(
      expect.objectContaining({
        target: {},
        scope: { paths: ["src/a.ts"] },
        review: { tasks: [{ id: "spec", instructions: "Review.", mode: "change" }] },
      }),
    );
    const request: RunReviewInput = mocks.runReview.mock.calls[0][0];
    expect(request.reviewers.forTask("spec").requestedThinkingLevel).toBe("high");
  });

  async function runLongReview() {
    const findings = Array.from({ length: 20 }, (_, index) => ({
      title: `Finding ${index}`,
      description: "evidence\n".repeat(150),
      blocksAcceptance: true,
      impact: "medium" as const,
      effort: "small" as const,
      confidence: 1,
    }));
    const result = details.results[0];
    if (result?.status !== "completed") throw new Error("Expected completed fixture.");
    mocks.runReview.mockImplementationOnce(async (request: RunReviewInput) =>
      withReviewCapture(request, {
        kind: "completed",
        details: {
          ...details,
          results: [
            {
              ...result,
              verdict: "issues",
              findings,
              findingCounts: {
                total: findings.length,
                blocking: findings.length,
                nonBlocking: 0,
                byImpact: { low: 0, medium: findings.length, high: 0 },
              },
            },
          ],
        },
      }),
    );
    const pi = await reviewPi();

    const output = (await getTool(pi, "review_run").execute(
      "call",
      { mode: "foreground", tasks: [{ id: "spec", instructions: "Review.", mode: "change" }] },
      undefined,
      undefined,
      reviewContext(),
    )) as { content: Array<{ text: string }>; details: { output: ReviewReportReference } };
    return { text: output.content[0]?.text ?? "", report: output.details.output };
  }

  it("keeps a spilled report and its post-review guidance within Pi's output limits", async () => {
    const { text, report } = await runLongReview();

    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(DEFAULT_MAX_BYTES);
    expect(text.split("\n").length).toBeLessThanOrEqual(DEFAULT_MAX_LINES);
    expect(text).toContain("post-review-policy");
    expect(report).toMatchObject({ compact: true, truncated: false });
    expect(text).toContain(report.fullOutputPath);
    const rest = readFileSync(report.fullOutputPath ?? "", "utf8");
    expect(text).toContain("Finding 19");
    expect(rest).toContain("Finding 19");
  });

  it("returns the head and says findings may be missing when the spill write fails", async () => {
    configureDebugRegistry({ enabled: true });
    // A temporary directory that cannot be created makes the spill write fail.
    vi.stubEnv("TMPDIR", join(tmpdir(), `missing-${process.pid}`, "deeper"));
    try {
      const { text, report } = await runLongReview();

      expect(report).toMatchObject({ truncated: true });
      expect(report.fullOutputPath).toBeUndefined();
      expect(text).toContain("Finding 0");
      expect(text).toContain("findings may be missing");
      const { events } = getDebugEvents({ source: "supi-review", category: "review-report" });
      expect(events).toEqual([
        expect.objectContaining({
          level: "warning",
          data: expect.objectContaining({ errorCode: "ENOENT" }),
        }),
      ]);
    } finally {
      vi.unstubAllEnvs();
      resetDebugRegistry();
    }
  });
});
