import { expect, it } from "vitest";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import {
  feedbackEntry,
  findingAssessment,
  type PilotFindingSpec,
  pilotEntry,
  pilotReviewRecords,
  pilotTaskObservation,
  reviewFeedbackRecord,
  temporaryDirectories,
  writeSessionEntries,
} from "../helpers/review-pilot.ts";

const temporary = temporaryDirectories();
const time = "2026-01-01T10:00:00Z";
const evidence = { fromCommit: "a".repeat(40), toCommit: "b".repeat(40), diffHash: "c".repeat(64) };
const blocker = { blocksAcceptance: true };
const confirmed = findingAssessment("same", 0, "confirmed", "relevant");
const late = findingAssessment("same", 1, "confirmed", "no-longer-applicable");

function review(
  primary: string,
  slot: number,
  findings: PilotFindingSpec[] = [],
  {
    selectedSlots,
    modelId = `provider/${slot}`,
    timeout = false,
    executionId = slot ? `${primary}-${slot}` : primary,
  }: { selectedSlots?: number[]; executionId?: string; modelId?: string; timeout?: boolean } = {},
) {
  const [start, completion] = pilotReviewRecords({
    executionId,
    startedAt: time,
    reviewer: { modelId },
    tasks: [
      timeout
        ? {
            taskId: "same",
            modelId,
            profile: null,
            mode: "change",
            status: "timeout",
            durationMs: 60_000,
            requestedThinkingLevel: "max",
            effectiveThinkingLevel: "high",
          }
        : pilotTaskObservation({
            taskId: "same",
            modelId,
            profile: null,
            findings,
          }),
    ],
  });
  const identity = {
    sessionId: "owner",
    workload: "committed-change" as const,
    ...(slot
      ? { role: "additional" as const, slot, requestedPrimaryExecutionId: primary }
      : { role: "primary" as const, selectedSlots }),
  };
  return [
    pilotEntry({ ...start, ...identity }),
    pilotEntry({
      ...completion,
      ...identity,
      evidence,
      ...(slot && { primaryExecutionId: primary, linkStatus: "ok" as const }),
    }),
  ];
}

it("credits a late shared blocker to both extras once each and applies corrected links on reopening", () => {
  const sessionsDir = temporary("pilot-causes-");
  const entries = [
    ...review("primary", 0, [{}]),
    ...review("primary", 1, [{}, blocker]),
    ...review("primary", 2, [{}, blocker]),
    feedbackEntry(reviewFeedbackRecord("primary", time, [confirmed])),
    feedbackEntry(reviewFeedbackRecord("primary-1", time, [confirmed, late])),
    feedbackEntry(
      reviewFeedbackRecord("primary-2", time, [
        confirmed,
        { ...late, duplicateOf: { executionId: "primary-1", taskId: "same", findingPosition: 1 } },
      ]),
    ),
    feedbackEntry(
      reviewFeedbackRecord("primary-1", time, [
        {
          ...confirmed,
          duplicateOf: { executionId: "primary", taskId: "same", findingPosition: 0 },
        },
      ]),
    ),
  ];
  writeSessionEntries(sessionsDir, "a.jsonl", entries);
  const report = readReviewPilotReport({ sessionsDir });
  expect(report.tasks.usefulness.hits).toBe(3);
  expect(report.selection?.comparisons).toMatchObject({
    groups: { samples: 1, additional: 2, additionalBlocking: 1 },
    reviewers: [
      {
        slot: 1,
        modelId: "provider/1",
        participatingSlots: [1, 2],
        additional: 1,
        additionalBlocking: 1,
        exclusive: 0,
      },
      {
        slot: 2,
        modelId: "provider/2",
        participatingSlots: [1, 2],
        additional: 2,
        additionalBlocking: 1,
        exclusive: 1,
        exclusiveBlocking: 0,
      },
    ],
  });
  writeSessionEntries(sessionsDir, "copy.jsonl", entries);
  expect(readReviewPilotReport({ sessionsDir }).selection).toEqual(report.selection);
});

it("subtracts reported causes even when only the other reviewer confirmed them", () => {
  const sessionsDir = temporary("pilot-refuted-");
  const duplicateOf = { executionId: "p-1", taskId: "same", findingPosition: 0 };
  const refuted = findingAssessment("same", 0, "refuted", "unknown");
  writeSessionEntries(sessionsDir, "a.jsonl", [
    ...review("p", 0, [{}]),
    ...review("p", 1, [blocker, blocker]),
    ...review("p", 2, [{}]),
    feedbackEntry(reviewFeedbackRecord("p", time, [{ ...refuted, duplicateOf }])),
    feedbackEntry(reviewFeedbackRecord("p-1", time, [confirmed, late])),
    feedbackEntry(
      reviewFeedbackRecord("p-2", time, [
        { ...refuted, duplicateOf: { ...duplicateOf, findingPosition: 1 } },
      ]),
    ),
  ]);
  expect(readReviewPilotReport({ sessionsDir }).selection?.comparisons).toMatchObject({
    groups: { samples: 1, additional: 1, additionalBlocking: 1 },
    reviewers: [
      { slot: 1, additional: 1, exclusive: 0 },
      { slot: 2, additional: 0, exclusive: 0 },
    ],
  });
});

it.each(["failed", "absent", "missing", "uncertain"] as const)(
  "keeps a decisive pair but withholds exclusivity when a selected sibling is %s",
  (status) => {
    const sessionsDir = temporary("pilot-gap-");
    const [start, end] = review("p", 2, [{}]);
    const failure = {
      ...(end as object),
      data: { ...(end as { data: object }).data, status: "failed", tasks: [] },
    };
    writeSessionEntries(sessionsDir, "a.jsonl", [
      ...review("p", 0, [], { selectedSlots: [1, 2] }),
      ...review("p", 1, [blocker]),
      feedbackEntry(reviewFeedbackRecord("p-1", time, [confirmed])),
      ...(status === "absent" ? [] : [start, status === "failed" ? failure : end]),
      ...(status === "uncertain"
        ? [
            feedbackEntry(
              reviewFeedbackRecord("p-2", time, [{ ...confirmed, correctness: "uncertain" }]),
            ),
          ]
        : []),
    ]);
    const result = readReviewPilotReport({ sessionsDir }).selection?.comparisons;
    expect(result?.groups).toMatchObject({ samples: 0, incomplete: 1, additional: null });
    expect(result?.reviewers[0]).toMatchObject({
      slot: 1,
      samples: 1,
      additional: 1,
      additionalBlocking: 1,
      exclusiveSamples: 0,
      exclusive: null,
      exclusiveBlocking: null,
    });
    expect(result?.excludedPairs).toBe(status === "absent" ? 0 : 1);
    if (status === "failed") {
      expect(result?.reviewers[1]).toMatchObject({
        slot: 2,
        modelId: "provider/2",
        samples: 0,
        excludedPairs: 1,
        assessments: { reported: 0 },
      });
    }
    if (status === "missing" || status === "uncertain") {
      expect(result?.reviewers[1]).toMatchObject({
        samples: 0,
        additional: null,
        excludedPairs: 1,
        assessments: { reported: 1, [status]: 1, decisiveCoverage: { rate: 0 } },
      });
    }
  },
);

it.each([false, true])(
  "requires a shared ancestry for judgments within one session (shared: %s)",
  (shared) => {
    const sessionsDir = temporary("pilot-tree-");
    const entries = [
      ...review("p", 0, [{}]),
      ...review("p", 1, [blocker]),
      feedbackEntry(reviewFeedbackRecord("p", time, [confirmed])),
      feedbackEntry(reviewFeedbackRecord("p-1", time, [confirmed])),
    ].map((entry, index) => ({
      ...(entry as object),
      id: String(index),
      parentId: index === 0 ? null : String(index === 5 && !shared ? 3 : index - 1),
    }));
    writeSessionEntries(sessionsDir, "tree.jsonl", entries);
    const result = readReviewPilotReport({ sessionsDir }).selection?.comparisons;
    expect(result).toMatchObject(
      shared
        ? { groups: { samples: 1, additional: 1 }, reviewers: [{ exclusive: 1 }], excludedPairs: 0 }
        : {
            groups: { samples: 0, incomplete: 1 },
            reviewers: [{ additional: null }],
            excludedPairs: 1,
          },
    );
  },
);

it("does not compare judgments on sibling histories or count an uncollected clean result", () => {
  const sessionsDir = temporary("pilot-forks-");
  const base = [...review("p", 0, [{}]), ...review("p", 1, [{}])];
  writeSessionEntries(sessionsDir, "a.jsonl", [
    ...base,
    feedbackEntry(reviewFeedbackRecord("p", time, [confirmed])),
    ...review("clean", 0),
    ...review("clean", 1).map((entry) => ({
      ...(entry as object),
      data: { ...(entry as { data: object }).data, delivery: "background" },
    })),
  ]);
  writeSessionEntries(sessionsDir, "b.jsonl", [
    ...base,
    feedbackEntry(reviewFeedbackRecord("p-1", time, [confirmed])),
  ]);
  expect(readReviewPilotReport({ sessionsDir }).selection?.comparisons).toMatchObject({
    groups: { samples: 0, incomplete: 2, additional: null },
    excludedPairs: 2,
  });
});

function usage(executionId: string, total: number, unpricedItems = 0) {
  return {
    type: "message",
    message: {
      role: "toolResult",
      toolName: "review_run",
      details: {
        kind: "review-batch",
        executionId,
        results: [{ taskId: "same", usage: { cost: { total, unpricedItems } } }],
      },
    },
  };
}

it("separates same-model custom task metrics by primary and second opinion slot", () => {
  const sessionsDir = temporary("pilot-role-");
  const shared = { modelId: "provider/shared" };
  writeSessionEntries(sessionsDir, "a.jsonl", [
    ...review("p", 0, [], shared),
    usage("p", 5),
    ...review("p", 1, [{}], shared),
    usage("p-1", 2),
    feedbackEntry(reviewFeedbackRecord("p-1", time, [confirmed])),
    ...review("p", 2, [], { ...shared, timeout: true }),
    usage("p-2", 3),
  ]);
  const { comparisons } = readReviewPilotReport({ sessionsDir }).tasks;
  expect(comparisons).toHaveLength(3);
  expect(comparisons.find(({ comparison }) => comparison.role === "primary")).toMatchObject({
    usage: { cost: { total: 5 } },
    outcomes: { timeout: 0 },
  });
  expect(comparisons.find(({ comparison }) => comparison.slot === 1)).toMatchObject({
    comparison: { role: "additional" },
    assessments: { confirmed: 1 },
    usefulness: { hits: 1, reviews: 1 },
    runtimeMs: { samples: 1, medianMs: 1_000 },
  });
  expect(comparisons.find(({ comparison }) => comparison.slot === 2)).toMatchObject({
    comparison: { role: "additional" },
    usage: { cost: { total: 3 } },
    outcomes: { timeout: 1 },
    runtimeMs: { medianMs: 60_000 },
  });
});

it("counts a retry's cause once per slot, pricing successful attempts apart from failures", () => {
  const sessionsDir = temporary("pilot-retry-");
  const [start, end] = review("p", 1, [], { executionId: "failed" });
  writeSessionEntries(sessionsDir, "a.jsonl", [
    ...review("p", 0),
    start,
    {
      ...(end as object),
      data: { ...(end as { data: object }).data, status: "failed", tasks: [] },
    },
    usage("failed", 20),
    ...review("p", 1, [{}]),
    usage("p-1", 2),
    feedbackEntry(reviewFeedbackRecord("p-1", time, [confirmed])),
    ...review("p", 1, [blocker], { executionId: "retry" }),
    usage("retry", 3),
    feedbackEntry(
      reviewFeedbackRecord("retry", time, [
        { ...confirmed, duplicateOf: { executionId: "p-1", taskId: "same", findingPosition: 0 } },
      ]),
    ),
  ]);
  const result = readReviewPilotReport({ sessionsDir }).selection;
  expect(result?.additional).toMatchObject({ attempts: 3, failed: 1, completed: 2 });
  expect(result?.comparisons).toMatchObject({
    groups: {
      samples: 1,
      incomplete: 0,
      additional: 1,
      additionalBlocking: 1,
      costPerAdditional: 5,
    },
    excludedPairs: 1,
    reviewers: expect.arrayContaining([
      expect.objectContaining({
        slot: 1,
        samples: 1,
        additional: 1,
        exclusive: 1,
        exclusiveBlocking: 1,
        costPerAdditional: 5,
      }),
      expect.objectContaining({
        slot: 1,
        samples: 0,
        excludedPairs: 1,
        excludedCost: { total: 20, observed: 1, missing: 0 },
      }),
    ]),
  });
});

it("prices exactly the comparable pairs, including clean runs but not unresolved ones", () => {
  const sessionsDir = temporary("pilot-price-");
  writeSessionEntries(sessionsDir, "a.jsonl", [
    ...review("clean", 0),
    ...review("clean", 1),
    usage("clean-1", 2),
    ...review("gap", 0, [{}]),
    ...review("gap", 1, [blocker]),
    feedbackEntry(reviewFeedbackRecord("gap-1", time, [confirmed])),
    usage("gap-1", 20),
  ]);
  const comparisons = () => readReviewPilotReport({ sessionsDir }).selection?.comparisons;
  expect(comparisons()?.reviewers).toMatchObject([
    { samples: 1, additional: 0, exclusive: 0, costPerAdditional: null },
  ]);
  writeSessionEntries(sessionsDir, "b.jsonl", [
    ...review("hit", 0),
    ...review("hit", 1, [blocker]),
    usage("hit-1", 4),
    feedbackEntry(reviewFeedbackRecord("hit-1", time, [confirmed])),
  ]);
  expect(comparisons()).toMatchObject({
    groups: { samples: 2, incomplete: 1, additional: 1, costPerAdditional: 6 },
    excludedPairs: 1,
    reviewers: [
      {
        samples: 2,
        additional: 1,
        exclusive: 1,
        exclusiveBlocking: 1,
        excludedPairs: 1,
        assessments: { reported: 2, confirmed: 2 },
        excludedCost: { total: 20, observed: 1, missing: 0 },
        cost: { total: 6, observed: 2, missing: 0 },
        costPerAdditional: 6,
      },
    ],
  });
  writeSessionEntries(sessionsDir, "c.jsonl", [
    ...review("missing", 0),
    ...review("missing", 1),
    ...review("partial", 0),
    ...review("partial", 1),
    usage("partial-1", 5, 1),
  ]);
  expect(comparisons()).toMatchObject({
    groups: { samples: 4, additional: 1, costPerAdditional: null },
    reviewers: [
      { samples: 4, cost: { total: 6, observed: 2, missing: 2 }, costPerAdditional: null },
    ],
  });
});

it("does not infer exclusivity when an explicitly linked sibling falls outside the window", () => {
  const sessionsDir = temporary("pilot-window-");
  const later = "2026-01-02T10:00:00Z";
  writeSessionEntries(sessionsDir, "a.jsonl", [
    ...review("p", 0),
    ...review("p", 1, [blocker]),
    feedbackEntry(reviewFeedbackRecord("p-1", time, [confirmed])),
    ...review("p", 2).map((entry) => ({
      ...(entry as object),
      data: { ...(entry as { data: object }).data, startedAt: later, settledAt: later },
    })),
  ]);
  const result = readReviewPilotReport({ sessionsDir, until: Date.parse(later) }).selection
    ?.comparisons;
  expect(result?.reviewers).toMatchObject([{ additional: 1, exclusive: null }]);
  expect(result?.groups).toMatchObject({ samples: 0, incomplete: 1 });
});
