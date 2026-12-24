import { readFileSync } from "node:fs";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReviewRunBatch } from "../../src/background/batch.ts";
import type { ReviewBatchHandle } from "../../src/background/handle.ts";
import * as rollout from "../../src/pilot-rollout.ts";
import { collectReviewBatch } from "../../src/tool/agent_result/result.ts";
import { formatReviewBatch } from "../../src/tool/review_run/format.ts";
import type { ReviewBatchDetails, ReviewReportReference } from "../../src/types.ts";
import {
  reviewHarness,
  submitReview,
  task,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { foregroundResult, numberedFinding } from "../helpers/review-feedback.ts";
import { containingLine } from "../helpers/review-fixtures.ts";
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
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Review report finding references", () => {
  it("shows unambiguous Review, task and finding references in a complete Foreground report", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const running = current.invoke("review_run", {
      mode: "foreground",
      tasks: [task("alpha"), task("beta")],
    });
    await waitForReviewers(current, 2, running);
    await submitReview(sdk, current, "alpha", [numberedFinding(0), numberedFinding(1)]);
    await submitReview(sdk, current, "beta", [numberedFinding(2)]);
    const result = await running;
    const details = result.details as unknown as ReviewBatchDetails;
    const executionId = details.executionId;

    expect(typeof executionId).toBe("string");
    expect(executionId?.length).toBeGreaterThan(0);
    // The report identity is the pilot's persisted execution identity.
    expect(pilotRecords(current.manager.getBranch())[0]?.executionId).toBe(executionId);
    const report = text(result);
    expect(report).toContain(`Review ID: ${executionId}`);
    expect(report).toContain("## alpha");
    expect(report).toContain("## beta");
    expect(containingLine(report, "[alpha#0]", "[F1]", "Finding 0")).toBeDefined();
    expect(containingLine(report, "[alpha#1]", "[F2]", "Finding 1")).toBeDefined();
    expect(containingLine(report, "[beta#0]", "[F1]", "Finding 2")).toBeDefined();
    expect(
      containingLine(formatReviewBatch(details), "[alpha#1]", "[F2]", "Finding 1"),
    ).toBeDefined();
  });

  it("keeps finding references in the spilled remainder of a long report", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const running = current.invoke("review_run", {
      mode: "foreground",
      tasks: [task("alpha")],
    });
    await waitForReviewers(current, 1, running);
    const longFindings = Array.from({ length: 8 }, (_, index) =>
      numberedFinding(index, "detail ".repeat(1_000)),
    );
    await submitReview(sdk, current, "alpha", longFindings);
    const result = await running;
    const details = result.details as unknown as ReviewBatchDetails & {
      output: ReviewReportReference;
    };

    expect(details.output.truncated).toBe(true);
    expect(text(result)).toContain(`Review ID: ${details.executionId}`);
    const spillPath = details.output.fullOutputPath ?? "";
    const spilled = readFileSync(spillPath, "utf8");
    for (let index = 0; index < longFindings.length; index++) {
      expect(
        containingLine(spilled, `[alpha#${index}]`, `[F${index + 1}]`, `Finding ${index}`),
      ).toBeDefined();
    }
    // Repeated reads return the same references from the spilled report.
    expect(readFileSync(spillPath, "utf8")).toBe(spilled);
    expect(spilled).toContain(`Review ID: ${details.executionId}`);
  });

  it("keeps Review and finding references in a spilled collected report", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    const batchId = (started.details as { batchId: string }).batchId;
    await waitForReviewers(current, 1);
    const longFindings = Array.from({ length: 8 }, (_, index) =>
      numberedFinding(index, "detail ".repeat(1_000)),
    );
    await submitReview(sdk, current, "alpha", longFindings);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    const collected = await current.invoke("agent_result", { batchId });
    const details = collected.details as unknown as ReviewBatchDetails & {
      output: ReviewReportReference;
    };

    expect(typeof details.executionId).toBe("string");
    expect(details.output.truncated).toBe(true);
    expect(text(collected)).toContain(`Review ID: ${details.executionId}`);
    expect(text(collected)).toContain("review_feedback");
    const spillPath = details.output.fullOutputPath ?? "";
    const spilled = readFileSync(spillPath, "utf8");
    expect(spilled).toContain(`Review ID: ${details.executionId}`);
    for (let index = 0; index < longFindings.length; index++) {
      expect(
        containingLine(spilled, `[alpha#${index}]`, `[F${index + 1}]`, `Finding ${index}`),
      ).toBeDefined();
    }
    // Repeated reads return the same references from the spilled collected report.
    expect(readFileSync(spillPath, "utf8")).toBe(spilled);
  });

  it.each([false, true])("links repeated collections with rollout=%s", async (active) => {
    if (active) vi.spyOn(rollout, "secondOpinionPilotActive", "get").mockReturnValue(true);
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    const batchId = (started.details as { batchId: string }).batchId;
    await waitForReviewers(current, 2);
    await submitReview(sdk, current, "alpha", [numberedFinding(0)]);
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());

    const partial = await current.invoke("agent_result", { batchId });
    const partialDetails = partial.details as { executionId?: string; complete?: boolean };
    expect(partialDetails.complete).toBe(false);
    expect(typeof partialDetails.executionId).toBe("string");
    expect(text(partial)).not.toContain("review_feedback");
    expect(text(partial)).not.toContain("The configured Post-Review Policy is");
    const executionId = partialDetails.executionId ?? "";
    expect(text(partial)).toContain(`Review ID: ${executionId}`);
    // Partial results may not carry stable finding numbers until the Review completes.
    expect(containingLine(text(partial), "[alpha#0]", "Finding 0")).toBeDefined();
    expect(text(partial)).not.toContain("[beta#0]");

    await submitReview(sdk, current, "beta", [numberedFinding(1)]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    const complete = await current.invoke("agent_result", { batchId });
    const completeDetails = complete.details as {
      executionId?: string;
      complete?: boolean;
      results: Array<{ taskId: string; status: string }>;
    };
    expect(completeDetails.complete).toBe(true);
    expect(completeDetails.executionId).toBe(executionId);
    const completeReport = text(complete);
    expect(completeReport).toContain(`Review ID: ${executionId}`);
    expect(containingLine(completeReport, "[alpha#0]", "[F1]", "Finding 0")).toBeDefined();
    expect(containingLine(completeReport, "[beta#0]", "[F1]", "Finding 1")).toBeDefined();
    expect(completeReport).toContain("The configured Post-Review Policy is `verify`");
    expect(completeReport).toContain("review_feedback");
    expect(completeReport).toContain(JSON.stringify(executionId));
    expect(pilotRecords(current.manager.getBranch())[0]?.executionId).toBe(executionId);

    const repeated = await current.invoke("agent_result", { batchId });
    expect(text(repeated).includes("review_feedback")).toBe(!active);
    expect((repeated.details as { executionId?: string }).executionId).toBe(executionId);
  });

  it("keeps an unmeasured foreground Review free of pilot IDs, references and feedback", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    const running = current.invoke("review_run", {
      mode: "foreground",
      tasks: [task("alpha")],
    });
    await waitForReviewers(current, 1, running);
    await submitReview(sdk, current, "alpha", [numberedFinding(0)]);
    const foreground = await running;
    const details = foreground.details as unknown as ReviewBatchDetails;

    expect(details).not.toHaveProperty("executionId");
    expect(text(foreground)).not.toContain("Review ID:");
    expect(text(foreground)).not.toContain("[alpha#");
    expect(text(foreground)).not.toContain("review_feedback");
    expect(text(foreground)).toContain("The configured Post-Review Policy is `verify`");
    expect(containingLine(text(foreground), "[F1]", "Finding 0")).toBeDefined();
  });

  it("keeps unmeasured Background collections free of pilot IDs, references and feedback", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    const batchId = (started.details as { batchId: string }).batchId;
    await waitForReviewers(current, 2);
    await submitReview(sdk, current, "alpha", [numberedFinding(0)]);
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());
    const partial = await current.invoke("agent_result", { batchId });
    expect(partial.details).not.toHaveProperty("executionId");
    expect(text(partial)).not.toContain("Review ID:");
    expect(text(partial)).not.toContain("[alpha#");
    expect(text(partial)).not.toContain("review_feedback");

    await submitReview(sdk, current, "beta", [numberedFinding(1)]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    const complete = await current.invoke("agent_result", { batchId });
    expect(complete.details).not.toHaveProperty("executionId");
    expect(text(complete)).not.toContain("Review ID:");
    expect(text(complete)).not.toContain("[alpha#");
    expect(text(complete)).not.toContain("[beta#");
    expect(text(complete)).not.toContain("review_feedback");
    expect(text(complete)).toContain("The configured Post-Review Policy is `verify`");
  });
});

function partialBatch(details: ReviewBatchDetails, batchId = "partial-batch"): ReviewRunBatch {
  const handle: ReviewBatchHandle = {
    batchId,
    runKeys: new Map(),
    result: new Promise<never>(() => undefined),
    tasks: details.review.tasks.map((entry) => ({ taskId: entry.id, mode: entry.mode })),
    outcome: () => undefined,
    partialDetails: () => details,
    snapshot: () => ({ results: details.results }),
    stop: async () => undefined,
  };
  return { handle, mode: "background", callId: "call-1", data: { postReviewPolicy: "verify" } };
}

const measuredFindingReview: ReviewBatchDetails = {
  kind: "review-batch",
  executionId: "execution-partial",
  snapshot: {
    requestedTarget: {},
    target: {
      fromCommit: "a".repeat(40),
      toCommit: "a".repeat(40),
      includeUncommittedChanges: true,
    },
    title: "Filesystem changes",
    changes: [{ status: "M", path: "src/a.ts", additions: 1, deletions: 0 }],
    diffHash: "b".repeat(64),
    stats: { files: 1, additions: 1, deletions: 0 },
  },
  review: { tasks: [{ id: "alpha", instructions: "Review.", mode: "change" }] },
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
      taskId: "alpha",
      mode: "change",
      modelId: "provider/model",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "max",
      packetHash: "c".repeat(64),
      verdict: "issues",
      findingCounts: {
        total: 1,
        blocking: 1,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 1 },
      },
      summary: "Found one.",
      criteriaCoverage: { status: "complete" },
      findings: [
        {
          title: "Bug",
          description: "Broken.",
          blocksAcceptance: true,
          impact: "high",
          effort: "small",
          confidence: 1,
        },
      ],
    },
  ],
};

describe("post-review feedback behavior", () => {
  const policies = ["ask", "verify", "verify-and-fix", "fix"] as const;

  it.each(policies)(
    "delivers the post-review feedback prompt with its policy and Review data under %s",
    async (policy) => {
      vi.spyOn(rollout, "secondOpinionPilotActive", "get").mockReturnValue(true);
      harness = await reviewHarness(sdk, { postReviewPolicy: policy }, { pilot: {} });
      const result = await foregroundResult(harness, sdk, { alpha: [numberedFinding(0)] });
      const details = result.details as unknown as ReviewBatchDetails;
      const executionId = details.executionId;
      expect(typeof executionId).toBe("string");
      if (typeof executionId !== "string") throw new Error("Missing Review identity.");
      const instruction = text(result);

      expect(instruction).toContain(
        `<extension-context source="supi-review" kind="post-review-policy" policy="${policy}">`,
      );
      expect(instruction).toContain("review_feedback");
      if (policy === "ask")
        expect(instruction).toMatch(/after .*choice.*verification.*review_feedback/i);
      expect(instruction).toContain(JSON.stringify(executionId));
      expect(containingLine(instruction, "[alpha#0]", "[F1]", "Finding 0")).toBeDefined();
    },
  );

  it("never requests feedback for a failed task without findings", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const running = harness.invoke("review_run", {
      mode: "foreground",
      tasks: [task("alpha")],
    });
    await waitForReviewers(harness, 1, running);
    harness.child("alpha").fail();
    const result = await running;
    const details = result.details as unknown as ReviewBatchDetails;
    expect(details.results[0]).toMatchObject({ status: "failed" });
    expect(text(result)).toContain("Status: failed");
    expect(text(result)).not.toContain("[alpha#");
    expect(text(result)).not.toContain("review_feedback");
    expect(text(result)).not.toContain("The configured Post-Review Policy is");
  });

  it.each([false, true])("keeps report-only terminal with rollout=%s", async (active) => {
    if (active) vi.spyOn(rollout, "secondOpinionPilotActive", "get").mockReturnValue(true);
    harness = await reviewHarness(sdk, { postReviewPolicy: "report" }, { pilot: {} });
    const result = await foregroundResult(harness, sdk, { alpha: [numberedFinding(0)] });
    const instruction = text(result);
    expect(instruction).toContain("The configured Post-Review Policy is `report`");
    if (active) {
      expect(instruction).toMatch(/review_feedback.*without inspection.*then stop/i);
    } else {
      expect(instruction).not.toContain("review_feedback");
    }
    expect(instruction).toContain(
      `Review ID: ${(result.details as unknown as ReviewBatchDetails).executionId}`,
    );
    expect(containingLine(instruction, "[alpha#0]", "[F1]", "Finding 0")).toBeDefined();
  });

  it("requests nothing for a zero-finding Review", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const result = await foregroundResult(harness, sdk, { alpha: [] });
    const details = result.details as unknown as ReviewBatchDetails;
    expect(typeof details.executionId).toBe("string");
    expect(text(result)).toContain("Review ID:");
    expect(text(result)).not.toContain("review_feedback");
    expect(text(result)).not.toContain("Post-Review Policy");
  });

  it("never adds a feedback request to a partial collection even when the Review is measured", () => {
    const result = collectReviewBatch(partialBatch(measuredFindingReview), "/repo");
    expect(text(result)).toContain("Review ID: execution-partial");
    expect(text(result)).toMatch(/finalizing/i);
    expect(text(result)).not.toMatch(/still running/i);
    expect(result.structuredContent).toMatchObject({
      complete: false,
      phase: "finalizing",
      pending: [],
    });
    expect(text(result)).toContain("[alpha#0] Bug");
    expect(text(result)).not.toContain("review_feedback");
    expect(text(result)).not.toContain("The configured Post-Review Policy is");
    expect(result.details).toMatchObject({ complete: false, executionId: "execution-partial" });
  });
});
