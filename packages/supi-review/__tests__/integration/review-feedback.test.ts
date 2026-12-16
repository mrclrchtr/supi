import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatReviewBatch } from "../../src/tool/review_run/format.ts";
import { reviewHarness, text } from "../helpers/background-review.ts";
import {
  expectStructuredOutput,
  feedbackEntries,
  foregroundReview,
  numberedFinding,
  submitFeedback,
} from "../helpers/review-feedback.ts";
import { containingLine } from "../helpers/review-fixtures.ts";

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

describe("review_feedback tool boundary", () => {
  it("records compact Finding Assessments for a complete report without changing the Review", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const details = await foregroundReview(current, sdk, {
      alpha: [numberedFinding(0), numberedFinding(1)],
      beta: [numberedFinding(2)],
    });
    const messagesBefore = JSON.stringify(current.manager.buildSessionContext().messages);
    const result = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        { taskId: "alpha", findingPosition: 1, correctness: "unverified", relevance: "unknown" },
      ],
    });

    expect(result.isError).toBeUndefined();
    const output = expectStructuredOutput(result);
    expect(output).toMatchObject({
      executionId: details.executionId,
      outcome: "recorded",
      recorded: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        { taskId: "alpha", findingPosition: 1, correctness: "unverified", relevance: "unknown" },
      ],
      rejected: [],
      missing: [{ taskId: "beta", findingPosition: 0 }],
    });
    expect(text(result)).toContain("alpha#0");
    expect(text(result)).toContain("beta#0");

    const entries = feedbackEntries(current.manager);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      version: 1,
      kind: "review-feedback",
      executionId: details.executionId,
      assessingModelId: "test/model",
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        { taskId: "alpha", findingPosition: 1, correctness: "unverified", relevance: "unknown" },
      ],
    });
    expect(entries[0]).toMatchObject({ recordedAt: expect.any(String) });
    const serializedRecord = JSON.stringify(entries[0]);
    expect(serializedRecord).not.toContain("Finding 0");
    expect(serializedRecord).not.toContain("Detail for finding 0.");
    expect(serializedRecord).not.toContain("Review alpha carefully.");
    expect(serializedRecord).not.toContain("Verdict");

    // Feedback never changes the original findings, Task Verdicts or model context.
    const originalReport = formatReviewBatch(details);
    expect(originalReport).toContain("Verdict: ISSUES");
    expect(containingLine(originalReport, "[alpha#0]", "[F1]", "Finding 0")).toBeDefined();
    expect(containingLine(originalReport, "[alpha#1]", "[F2]", "Finding 1")).toBeDefined();
    expect(containingLine(originalReport, "[beta#0]", "[F1]", "Finding 2")).toBeDefined();
    expect(JSON.stringify(current.manager.buildSessionContext().messages)).toBe(messagesBefore);
    const storedReport = current.manager
      .getBranch()
      .find(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolName === "review_run",
      );
    if (storedReport?.type !== "message" || storedReport.message.role !== "toolResult") {
      throw new Error("Missing stored Review report.");
    }
    expect(storedReport.message.details).toEqual(details);
  });

  it("separates correctness from current relevance and keeps missing assessments distinct", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const details = await foregroundReview(current, sdk, {
      alpha: [numberedFinding(0), numberedFinding(1), numberedFinding(2), numberedFinding(3)],
      beta: [numberedFinding(4)],
    });
    const result = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        {
          taskId: "alpha",
          findingPosition: 0,
          correctness: "confirmed",
          relevance: "no-longer-applicable",
        },
        { taskId: "alpha", findingPosition: 1, correctness: "refuted", relevance: "unknown" },
        { taskId: "alpha", findingPosition: 2, correctness: "uncertain", relevance: "relevant" },
        { taskId: "alpha", findingPosition: 3, correctness: "unverified", relevance: "unknown" },
      ],
    });

    expect(result.isError).toBeUndefined();
    const output = expectStructuredOutput(result);
    expect(output.outcome).toBe("recorded");
    expect(output.recorded).toHaveLength(4);
    expect(output.rejected).toEqual([]);
    expect(output.missing).toEqual([{ taskId: "beta", findingPosition: 0 }]);
  });
});
