import { expect, it, vi } from "vitest";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import {
  pilotEntry,
  savedReviewRecords,
  temporaryDirectories,
  writeSessionEntries,
} from "../helpers/review-pilot.ts";

vi.mock("../../src/pilot-rollout.ts", () => ({ secondOpinionPilotActive: true }));

const tempDir = temporaryDirectories();
const reviewer = {
  modelId: "test/a",
  requestedThinkingLevel: "medium",
  effectiveThinkingLevel: "medium",
} as const;
const review = { startedAt: "2026-12-01T00:00:00Z", durationMs: 100, reviewer };
const task = { ...reviewer, taskId: "check", mode: "change", profile: "states" } as const;

function delivery(executionId: string, results: unknown[], complete?: boolean) {
  return {
    type: "message",
    message: {
      role: "toolResult",
      toolName: complete === undefined ? "review_run" : "agent_result",
      details: { kind: "review-batch", executionId, results, complete },
      content: [{ type: "text", text: "PRIVATE REPORT" }],
    },
  };
}

it("charges each measured task once across recovery, partial collections and copied sessions", () => {
  const sessionsDir = tempDir("supi-review-usage-");
  const records = savedReviewRecords({
    ...review,
    executionId: "batch",
    delivery: "background",
    tasks: [
      {
        ...task,
        status: "completed",
        criteriaCoverage: "complete",
        verdict: "pass",
        recovery: {
          status: "succeeded",
          attempts: [{ kind: "submission-recovery", modelId: "test/b", outcome: "submitted" }],
        },
      },
      { ...task, taskId: "other", modelId: "test/b", profile: null, status: "timeout" },
    ],
  });
  const usage = {
    input: 10,
    output: 5,
    cacheRead: 50,
    cacheWrite: 2,
    totalTokens: 67,
    cost: { total: 0.25 },
  };
  const first = { taskId: "check", usage, submissionRecovery: { attempts: [{ usage }] } };
  const second = {
    taskId: "other",
    usage: { ...usage, cost: { total: 0, totalFromProvider: true } },
  };
  const entries = [
    ...records.map(pilotEntry),
    delivery("batch", [first], false),
    delivery("batch", [first, second], true),
    delivery("batch", [first, second], true),
    { type: "message", message: { role: "assistant", usage } },
  ];
  writeSessionEntries(sessionsDir, "original.jsonl", entries);
  writeSessionEntries(sessionsDir, "copy.jsonl", entries);
  const report = readReviewPilotReport({ sessionsDir });
  expect(report.tasks.usage).toEqual({
    input: { observed: 2, missing: 0, total: 20 },
    output: { observed: 2, missing: 0, total: 10 },
    cacheRead: { observed: 2, missing: 0, total: 100 },
    cacheWrite: { observed: 2, missing: 0, total: 4 },
    totalTokens: { observed: 2, missing: 0, total: 134 },
    tokensWithoutCacheReads: { observed: 2, missing: 0, total: 34 },
    cost: { observed: 2, missing: 0, total: 0.25 },
  });
  expect(report.tasks.comparisons).toMatchObject([
    { comparison: { modelId: "test/a", profile: "states" }, usage: { cost: { total: 0.25 } } },
    {
      comparison: { modelId: "test/b", profile: null },
      usage: { cost: { observed: 1, total: 0 } },
    },
  ]);
  expect(JSON.stringify(report)).not.toContain("PRIVATE REPORT");
});

it("distinguishes missing historical data from zero and fills gaps without borrowing another execution's price", () => {
  const sessionsDir = tempDir("supi-review-usage-");
  const failed = { ...task, status: "failed", failureCode: "prompt-rejected" } as const;
  const records = ["old", "new", "partial"].flatMap((executionId) =>
    savedReviewRecords({
      ...review,
      executionId,
      delivery: executionId === "partial" ? "background" : "foreground",
      tasks: [failed],
    }).map(pilotEntry),
  );
  const zero = { taskId: "check", usage: { totalTokens: 0, cost: { total: 0 } } };
  const partial = { taskId: "check", usage: { totalTokens: 12, cacheRead: 2, cost: { total: 1 } } };
  const deliveries = [
    delivery("new", [zero]),
    delivery("partial", [partial], false),
    delivery("other", [partial]),
  ];
  writeSessionEntries(sessionsDir, "session.jsonl", [...records, ...deliveries]);
  const report = readReviewPilotReport({ sessionsDir });
  expect(report.tasks.usage).toMatchObject({
    cost: { observed: 1, missing: 2, total: 1 },
    totalTokens: { observed: 2, missing: 1, total: 12 },
    tokensWithoutCacheReads: { observed: 1, missing: 2, total: 10 },
    input: { observed: 0, missing: 3, total: null },
  });
  const historicalCopy = delivery(
    "partial",
    [{ taskId: "check", usage: { totalTokens: 12 } }],
    false,
  );
  writeSessionEntries(sessionsDir, "session.jsonl", [...records, historicalCopy, ...deliveries]);
  expect(readReviewPilotReport({ sessionsDir })).toEqual(report);
});
