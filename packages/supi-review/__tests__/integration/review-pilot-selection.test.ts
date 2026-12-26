import { expect, it } from "vitest";
import type { ReviewPilotStartRecord } from "../../src/pilot/records.ts";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import {
  feedbackEntry,
  findingAssessment,
  pilotEntry,
  pilotReviewRecords,
  pilotTaskObservation,
  reviewFeedbackRecord,
  temporaryDirectories,
  writeSessionEntries,
} from "../helpers/review-pilot.ts";

const tempDir = temporaryDirectories();
const evidence = { fromCommit: "a".repeat(40), toCommit: "b".repeat(40), diffHash: "c".repeat(64) };
const clean = pilotTaskObservation({ taskId: "same", profile: null });

function records(executionId: string, task = clean) {
  return pilotReviewRecords({
    executionId,
    startedAt: "2026-12-01T00:00:00Z",
    delivery: "background",
    tasks: [task],
  });
}

function primary(
  executionId: string,
  workload: ReviewPilotStartRecord["workload"],
  selectedSlots?: number[],
) {
  const [start, completion] = records(executionId);
  const identity = { role: "primary" as const, sessionId: "owner", workload, selectedSlots };
  return [
    pilotEntry({ ...start, ...identity }),
    pilotEntry({
      ...completion,
      ...identity,
      evidence: workload === "committed-change" ? evidence : undefined,
    }),
  ];
}

it("distinguishes declared selection, deliberate skips and missing decisions on repeated changes", () => {
  const sessionsDir = tempDir("supi-selection-");
  const entries = [
    ...primary("one", "committed-change", [1, 4, 9]),
    ...primary("duplicate", "committed-change", [4, 4]),
    ...primary("repeat", "committed-change", []),
    ...primary("unknown", "committed-change"),
    ...primary("tree", "working-tree"),
    ...primary("state", "state-only"),
    ...primary("continue", "follow-up"),
    ...primary("fix", "verification"),
    ...records("legacy").map(pilotEntry),
  ];
  writeSessionEntries(sessionsDir, "one.jsonl", entries);
  writeSessionEntries(sessionsDir, "copy.jsonl", entries);
  const report = readReviewPilotReport({ sessionsDir });
  expect(report.selection).toMatchObject({
    changes: { eligible: 1, selected: 1 },
    primaries: { eligible: 4, selected: 1, skipped: 1, unknownSelection: 2 },
    excluded: { workingTree: 1, stateOnly: 1, followUp: 1, verification: 1, unknown: 1 },
    additional: { attempts: 0 },
  });
});

it("counts reminder delivery and subsequent submissions separately from unmeasured reviews", () => {
  const sessionsDir = tempDir("supi-reminders-");
  function opinion(id: string, remainingMs: number | null, timeout = false) {
    const [start, end] = records(id);
    const identity = { role: "additional" as const, slot: 2, sessionId: "owner" };
    const submissionReminder = {
      timeoutMs: 600_000,
      remainingMs,
      ...(!timeout && { singleCharacterSummary: id === "short" }),
    };
    const tasks = timeout
      ? [
          {
            ...clean,
            status: "timeout" as const,
            verdict: undefined,
            criteriaCoverage: undefined,
            findingCounts: undefined,
            findings: undefined,
          },
        ]
      : end.tasks;
    return [
      pilotEntry({ ...start, ...identity }),
      pilotEntry({ ...end, ...identity, reviewerSessionStarted: true, tasks, submissionReminder }),
    ];
  }
  writeSessionEntries(sessionsDir, "history.jsonl", [
    ...primary("primary", "committed-change"),
    ...records("legacy").map((r) => pilotEntry({ ...r, role: "additional", slot: 2 })),
    ...opinion("short", 100_000),
    ...opinion("late", 20_000, true),
    ...opinion("early", null),
    ...opinion("stalled", null, true),
    ...opinion("invalid", 610_000),
  ]);
  const report = readReviewPilotReport({ sessionsDir });
  expect(report.coverage.invalidRecords).toBe(1);
  expect(report.selection.reminders).toMatchObject({
    delivered: 2,
    withoutDelivery: { completed: 1, timeout: 1 },
    submittedAfterDelivery: { numerator: 1, denominator: 2 },
    remaining: { samples: 2, medianMs: 60_000 },
    singleCharacterSummaries: { numerator: 1, denominator: 2 },
  });
});

it("counts failed launches, retries and assessed clean results without crediting unrelated attempts", () => {
  const sessionsDir = tempDir("supi-attempts-");
  function extra(id: string, task = clean) {
    const [start, completion] = records(id, task);
    const identity = {
      role: "additional" as const,
      sessionId: "owner",
      slot: 1,
      requestedPrimaryExecutionId: "primary",
    };
    const done = {
      ...completion,
      ...identity,
      primaryExecutionId: "primary",
      evidence,
      linkStatus: "ok" as const,
      reviewerSessionStarted: true,
    };
    return [pilotEntry({ ...start, ...identity }), pilotEntry(done)];
  }
  const [failedStart, failed] = records("launch");
  const identity = {
    role: "additional" as const,
    sessionId: "owner",
    slot: 2,
    requestedPrimaryExecutionId: "primary",
  };
  const entries = [
    ...primary("primary", "committed-change"),
    pilotEntry({ ...failedStart, ...identity }),
    pilotEntry({
      ...failed,
      ...identity,
      status: "failed",
      tasks: [],
      linkStatus: "ok",
      reviewerSessionStarted: false,
    }),
    ...extra("retry"),
    ...extra(
      "partly-rated",
      pilotTaskObservation({ taskId: "same", profile: null, findings: [{}, {}] }),
    ),
    feedbackEntry(
      reviewFeedbackRecord("partly-rated", "2026-12-01T01:00:00Z", [
        findingAssessment("same", 0, "confirmed", "relevant"),
      ]),
    ),
    extra("interrupted")[0],
    ...extra("partial", { ...clean, criteriaCoverage: "incomplete" }),
    ...extra("unassessed", pilotTaskObservation({ taskId: "same", profile: null, findings: [{}] })),
    ...extra("late", {
      taskId: "same",
      profile: null,
      mode: "change",
      status: "timeout",
      modelId: "test/model",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "high",
    }),
    ...records("standalone").map((r) => pilotEntry({ ...r, role: "additional", slot: 2 })),
    ...records("mismatch").map((r) =>
      pilotEntry({
        ...r,
        ...identity,
        ...(r.kind === "review-completion" && { linkStatus: "mismatch" as const }),
      }),
    ),
  ];
  const mismatched = tempDir("supi-mismatched-");
  const [early, late] = records("outside");
  writeSessionEntries(mismatched, "history.jsonl", [
    ...primary("primary", "committed-change"),
    pilotEntry({ ...early, ...identity }),
    pilotEntry({ ...late, ...identity, startedAt: "2026-11-30T23:59:59Z" }),
  ]);
  const window = readReviewPilotReport({
    sessionsDir: mismatched,
    since: Date.parse(early.startedAt),
  });
  expect(window.selection.excluded.unpaired).toBe(1);

  const reordered = tempDir("supi-reordered-");
  writeSessionEntries(reordered, "history.jsonl", [
    ...extra("early").map((entry, index) => ({
      ...(entry as object),
      parentId: index === 0 ? "review-start-primary" : "review-start-early",
    })),
    ...primary("primary", "committed-change"),
  ]);
  expect(readReviewPilotReport({ sessionsDir: reordered }).selection.additional.attempts).toBe(1);

  const sibling = extra("foreign").map((entry, index) => ({
    ...(entry as object),
    parentId: index === 0 ? "root" : "review-start-foreign",
  }));
  writeSessionEntries(sessionsDir, "sibling.jsonl", [
    { id: "root", parentId: null },
    ...primary("primary", "committed-change").map((entry, index) => ({
      ...(entry as object),
      parentId: index === 0 ? "root" : "review-start-primary",
    })),
    ...sibling,
  ]);
  writeSessionEntries(sessionsDir, "history.jsonl", entries);
  writeSessionEntries(sessionsDir, "copy.jsonl", entries);
  expect(readReviewPilotReport({ sessionsDir }).selection).toMatchObject({
    primaries: { selected: 1, unknownSelection: 0 },
    excluded: { unpaired: 3 },
    changes: { completed: 1, assessed: 1 },
    additional: {
      attempts: 7,
      pendingLink: 1,
      missingCompletion: 1,
      unknownSessionStart: 1,
      started: 5,
      completed: 4,
      partialAssessments: 1,
      assessed: 1,
      incompleteCoverage: 1,
      missingAssessments: 1,
      failed: 1,
      timeout: 1,
    },
  });
});
