import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reviewHarness } from "../helpers/background-review.ts";
import {
  expectStructuredOutput,
  feedbackEntries,
  foregroundReview,
  numberedFinding,
  submitFeedback,
} from "../helpers/review-feedback.ts";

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

describe("review_feedback validation", () => {
  it("rejects unknown and foreign references without losing independently valid entries", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const reviewDetails = await foregroundReview(current, sdk, {
      alpha: [numberedFinding(0), numberedFinding(1)],
    });
    const otherDetails = await foregroundReview(current, sdk, {
      gamma: [numberedFinding(2)],
    });
    const result = await submitFeedback(current, {
      executionId: reviewDetails.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        {
          taskId: "alpha",
          findingPosition: 0,
          correctness: "confirmed",
          relevance: "relevant",
          duplicateOf: { taskId: "gamma", findingPosition: 0 },
        },
        {
          taskId: "alpha",
          findingPosition: 1,
          correctness: "confirmed",
          relevance: "relevant",
          duplicateOf: { taskId: "ghost", findingPosition: 0 },
        },
        { taskId: "alpha", findingPosition: 9, correctness: "confirmed", relevance: "relevant" },
        { taskId: "gamma", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    });

    expect(result.isError).toBe(true);
    const output = expectStructuredOutput(result);
    expect(output.outcome).toBe("invalid");
    expect(output.recorded).toEqual([
      { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
    ]);
    expect(output.rejected).toHaveLength(4);
    expect(output.rejected).toEqual(
      expect.arrayContaining([
        {
          taskId: "alpha",
          findingPosition: 0,
          field: "duplicateOf",
          reason: "foreign",
        },
        {
          taskId: "alpha",
          findingPosition: 1,
          field: "duplicateOf",
          reason: "unknown",
        },
        { taskId: "alpha", findingPosition: 9, field: "finding", reason: "unknown" },
        { taskId: "gamma", findingPosition: 0, field: "finding", reason: "foreign" },
      ]),
    );
    expect(output.missing).toEqual([{ taskId: "alpha", findingPosition: 1 }]);
    const entries = feedbackEntries(current.manager);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      executionId: reviewDetails.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    });

    const other = await submitFeedback(current, {
      executionId: otherDetails.executionId,
      assessments: [
        {
          taskId: "gamma",
          findingPosition: 0,
          correctness: "confirmed",
          relevance: "no-longer-applicable",
        },
      ],
    });
    expect(other.isError).toBeUndefined();
    expect(expectStructuredOutput(other).missing).toEqual([]);
    expect(feedbackEntries(current.manager)).toHaveLength(2);
  });

  it("rejects self-links and duplicate cycles while keeping valid links across tasks", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const details = await foregroundReview(current, sdk, {
      alpha: [numberedFinding(0), numberedFinding(1)],
      beta: [numberedFinding(2)],
    });
    const first = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        {
          taskId: "alpha",
          findingPosition: 0,
          correctness: "confirmed",
          relevance: "relevant",
          duplicateOf: { taskId: "alpha", findingPosition: 0 },
        },
        {
          taskId: "alpha",
          findingPosition: 1,
          correctness: "confirmed",
          relevance: "relevant",
          duplicateOf: { taskId: "beta", findingPosition: 0 },
        },
        {
          taskId: "beta",
          findingPosition: 0,
          correctness: "refuted",
          relevance: "no-longer-applicable",
          duplicateOf: { taskId: "alpha", findingPosition: 1 },
        },
      ],
    });

    expect(first.isError).toBe(true);
    const firstOutput = expectStructuredOutput(first);
    expect(firstOutput.outcome).toBe("invalid");
    expect(firstOutput.recorded).toHaveLength(1);
    expect(firstOutput.recorded[0]).toMatchObject({
      taskId: "alpha",
      findingPosition: 1,
      duplicateOf: { taskId: "beta", findingPosition: 0 },
    });
    expect(firstOutput.rejected).toEqual(
      expect.arrayContaining([
        { taskId: "alpha", findingPosition: 0, field: "duplicateOf", reason: "self" },
        { taskId: "beta", findingPosition: 0, field: "duplicateOf", reason: "cycle" },
      ]),
    );
    expect(firstOutput.missing).toEqual([
      { taskId: "alpha", findingPosition: 0 },
      { taskId: "beta", findingPosition: 0 },
    ]);

    const cycleCorrection = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        {
          taskId: "beta",
          findingPosition: 0,
          correctness: "refuted",
          relevance: "relevant",
          duplicateOf: { taskId: "alpha", findingPosition: 1 },
        },
      ],
    });
    expect(cycleCorrection.isError).toBe(true);
    const cycleOutput = expectStructuredOutput(cycleCorrection);
    expect(cycleOutput.rejected).toEqual([
      { taskId: "beta", findingPosition: 0, field: "duplicateOf", reason: "cycle" },
    ]);
    expect(feedbackEntries(current.manager)).toHaveLength(1);

    const dropLink = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 1, correctness: "uncertain", relevance: "relevant" },
      ],
    });
    expect(dropLink.isError).toBeUndefined();
    expect(feedbackEntries(current.manager)).toHaveLength(2);
    expect(feedbackEntries(current.manager)[1]).toMatchObject({
      assessments: [
        { taskId: "alpha", findingPosition: 1, correctness: "uncertain", relevance: "relevant" },
      ],
    });

    const nowValid = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        {
          taskId: "beta",
          findingPosition: 0,
          correctness: "refuted",
          relevance: "no-longer-applicable",
          duplicateOf: { taskId: "alpha", findingPosition: 1 },
        },
      ],
    });
    expect(nowValid.isError).toBeUndefined();
    expect(expectStructuredOutput(nowValid).missing).toEqual([
      { taskId: "alpha", findingPosition: 0 },
    ]);
    expect(feedbackEntries(current.manager)).toHaveLength(3);
  });

  it("applies identical retries idempotently and supersedes only addressed assessments", async () => {
    harness = await reviewHarness(sdk, {}, { pilot: {} });
    const current = harness;
    const details = await foregroundReview(current, sdk, {
      alpha: [numberedFinding(0), numberedFinding(1), numberedFinding(2)],
    });
    const initial = {
      executionId: details.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        { taskId: "alpha", findingPosition: 1, correctness: "unverified", relevance: "unknown" },
      ],
    };
    await submitFeedback(current, initial);
    const storedBefore = JSON.stringify(feedbackEntries(current.manager));
    const retry = await submitFeedback(current, initial);
    expect(retry.isError).toBeUndefined();
    expect(expectStructuredOutput(retry)).toMatchObject({
      outcome: "recorded",
      missing: [{ taskId: "alpha", findingPosition: 2 }],
    });
    expect(JSON.stringify(feedbackEntries(current.manager))).toBe(storedBefore);
    expect(feedbackEntries(current.manager)).toHaveLength(1);

    const correction = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 1, correctness: "refuted", relevance: "relevant" },
      ],
    });
    expect(correction.isError).toBeUndefined();
    const entries = feedbackEntries(current.manager);
    expect(entries).toHaveLength(2);
    expect(entries[1]).toEqual({
      version: 1,
      kind: "review-feedback",
      executionId: details.executionId,
      recordedAt: expect.any(String),
      assessingModelId: "test/model",
      assessments: [
        { taskId: "alpha", findingPosition: 1, correctness: "refuted", relevance: "relevant" },
      ],
    });

    const omitted = await submitFeedback(current, {
      executionId: details.executionId,
      assessments: [],
    });
    expect(omitted.isError).toBeUndefined();
    const omittedOutput = expectStructuredOutput(omitted);
    expect(omittedOutput.recorded).toEqual([]);
    expect(omittedOutput.missing).toEqual([{ taskId: "alpha", findingPosition: 2 }]);
    expect(feedbackEntries(current.manager)).toHaveLength(2);
  });
});
