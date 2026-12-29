import { combineAgentRunUsage } from "@mrclrchtr/supi-agent-runtime/api";
import { expect, it } from "vitest";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import {
  pilotEntry,
  savedReviewRecords,
  temporaryDirectories,
  writeSessionEntries,
} from "../helpers/review-pilot.ts";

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

it.each([
  {
    scenario: "keeps a reviewer price missing when only auxiliary calls have prices",
    tokens: 10,
    cost: { observed: 0, missing: 1, total: null },
    totalTokens: 30,
  },
  {
    scenario: "counts priced retries after a failed request with no tokens",
    tokens: 0,
    cost: { observed: 1, missing: 0, total: 3 },
    totalTokens: 20,
  },
])("$scenario", ({ tokens, cost, totalTokens }) => {
  const sessionsDir = tempDir("supi-review-usage-");
  const records = savedReviewRecords({
    ...review,
    executionId: "mixed",
    delivery: "foreground",
    tasks: [{ ...task, status: "timeout" }],
  });
  const call = (total: number, input = 10) => ({
    input,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: input,
    cost: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total },
  });
  const usage = combineAgentRunUsage([call(0, tokens), call(1), call(2)]);
  writeSessionEntries(sessionsDir, "session.jsonl", [
    ...records.map(pilotEntry),
    delivery("mixed", [{ taskId: "check", usage }]),
  ]);
  expect(readReviewPilotReport({ sessionsDir }).tasks.usage).toMatchObject({
    cost,
    totalTokens: { observed: 1, total: totalTokens },
  });
});

it.each([
  { status: "not-started", pendingModelId: undefined, total: 1 },
  { status: "interrupted", pendingModelId: undefined, total: 1 },
  { status: "interrupted", pendingModelId: "test/b", total: null },
  { status: "exhausted", pendingModelId: undefined, total: null },
])(
  "prices empty recovery only when no model was selected: $status $pendingModelId",
  ({ status, pendingModelId, total }) => {
    const sessionsDir = tempDir("supi-review-usage-");
    const records = savedReviewRecords({
      ...review,
      executionId: "guard",
      delivery: "foreground",
      tasks: [{ ...task, status: "failed", failureCode: "missing-structured-output" }],
    });
    writeSessionEntries(sessionsDir, "session.jsonl", [
      ...records.map(pilotEntry),
      delivery("guard", [
        {
          taskId: "check",
          usage: { totalTokens: 10, cost: { total: 1 } },
          submissionRecovery: {
            guardTrigger: "duplicate_submission",
            status,
            attempts: [],
            pendingModelId,
          },
        },
      ]),
    ]);
    expect(readReviewPilotReport({ sessionsDir }).tasks.usage).toMatchObject({
      cost: { total },
      totalTokens: { total: 10 },
    });
  },
);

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
  const first = {
    taskId: "check",
    usage,
    submissionRecovery: { attempts: [{ usage: { cost: { total: 0.1 } } }] },
  };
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

it("requires itemized recovery evidence unless the provider confirms the aggregate", () => {
  const sessionsDir = tempDir("supi-review-usage-");
  const aggregate = { taskId: "check", usage: { totalTokens: 10, cost: { total: 1 } } };
  const entries = ["unpriced-first", "unpriced-retry", "missing", "fresh", "fresh-est"].flatMap(
    (executionId) => {
      const records = savedReviewRecords({
        ...review,
        executionId,
        delivery: "background",
        tasks: [
          {
            ...task,
            status: "completed",
            criteriaCoverage: "complete",
            verdict: "pass",
            recovery: {
              status: "succeeded",
              attempts: [
                {
                  kind: executionId.startsWith("fresh")
                    ? "fresh-inspection"
                    : "submission-recovery",
                  modelId: "test/b",
                  outcome: "submitted",
                },
              ],
            },
          },
        ],
      });
      const total = executionId === "unpriced-first" ? 1 : 0;
      const result = {
        ...aggregate,
        submissionRecovery: { attempts: [{ usage: { cost: { total } } }] },
      };
      return [
        ...records.map(pilotEntry),
        ...(executionId.startsWith("unpriced") ? [delivery(executionId, [result], false)] : []),
        delivery(
          executionId,
          [
            executionId === "fresh"
              ? {
                  ...aggregate,
                  usage: { totalTokens: 10, cost: { total: 0, totalFromProvider: true } },
                }
              : aggregate,
          ],
          true,
        ),
      ];
    },
  );
  writeSessionEntries(sessionsDir, "session.jsonl", entries);
  expect(readReviewPilotReport({ sessionsDir }).tasks.usage).toMatchObject({
    cost: { observed: 1, missing: 4, total: 0 },
    totalTokens: { observed: 5, total: 50 },
  });
});

it("does not require a price for a model switch that failed before prompting", () => {
  const sessionsDir = tempDir("supi-review-usage-");
  const attempts = [
    { kind: "submission-recovery", modelId: "test/a", outcome: "no-terminal-output" },
    { kind: "submission-recovery", modelId: "test/b", outcome: "model-switch-failed" },
  ] as const;
  const records = savedReviewRecords({
    ...review,
    executionId: "switch",
    delivery: "foreground",
    tasks: [
      {
        ...task,
        status: "failed",
        failureCode: "missing-structured-output",
        recovery: { status: "exhausted", attempts: [...attempts] },
      },
      {
        ...task,
        taskId: "fallback",
        status: "failed",
        failureCode: "missing-structured-output",
        recovery: { status: "exhausted", attempts: [{ ...attempts[1], kind: "fresh-inspection" }] },
      },
    ],
  });
  const result = {
    taskId: "check",
    usage: { cost: { total: 1 } },
    submissionRecovery: {
      attempts: [{ ...attempts[0], usage: { cost: { total: 0.1 } } }, attempts[1]],
    },
  };
  writeSessionEntries(sessionsDir, "session.jsonl", [
    ...records.map(pilotEntry),
    delivery("switch", [result, { taskId: "fallback", usage: { cost: { total: 2 } } }]),
  ]);
  expect(readReviewPilotReport({ sessionsDir }).tasks.usage?.cost).toEqual({
    observed: 2,
    missing: 0,
    total: 3,
  });
});

it("counts excluded task deliveries once when a measured Review never records completion", () => {
  const sessionsDir = tempDir("supi-review-usage-");
  const [start] = savedReviewRecords({
    ...review,
    executionId: "unfinished",
    delivery: "background",
    tasks: [
      { ...task, status: "timeout" },
      { ...task, taskId: "pending", status: "timeout" },
    ],
  });
  const partial = delivery("unfinished", [{ taskId: "check", usage: { totalTokens: 10 } }], false);
  writeSessionEntries(sessionsDir, "session.jsonl", [pilotEntry(start), partial, partial]);
  const report = readReviewPilotReport({ sessionsDir });
  expect(report.reviews).toMatchObject({
    missingCompletions: 1,
    excludedUsageTasksWithoutCompletion: 1,
  });
  expect(report.tasks.usage?.totalTokens.total).toBeNull();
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
