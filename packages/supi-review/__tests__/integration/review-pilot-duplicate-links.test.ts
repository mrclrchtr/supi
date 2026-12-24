import { expect, it, vi } from "vitest";
import { readReviewPilotEntries, readReviewPilotReport } from "../../src/pilot/report.ts";
import { analyzeReviewPilotSessions } from "../../src/pilot/report-metrics.ts";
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

vi.mock("../../src/pilot-rollout.ts", () => ({ secondOpinionPilotActive: true }));
const temporary = temporaryDirectories();
const time = "2026-01-01T10:00:00Z";
const evidence = { fromCommit: "a".repeat(40), toCommit: "b".repeat(40), diffHash: "c".repeat(64) };
function participant(
  executionId: string,
  slot?: number,
  sessionId = "owner",
  {
    delivery = "foreground",
    startedAt = time,
  }: { delivery?: "foreground" | "background"; startedAt?: string } = {},
) {
  const [start, completion] = pilotReviewRecords({
    executionId,
    startedAt,
    delivery,
    tasks: [pilotTaskObservation({ taskId: "same", profile: null, findings: [{}, {}] })],
  });
  const identity = slot
    ? { role: "additional" as const, slot, requestedPrimaryExecutionId: "primary" }
    : { role: "primary" as const };
  return [
    pilotEntry({ ...start, ...identity, sessionId: "owner" }),
    pilotEntry({
      ...completion,
      ...identity,
      sessionId,
      evidence,
      ...(slot ? { primaryExecutionId: "primary", linkStatus: "ok" as const } : {}),
    }),
  ];
}
const first = findingAssessment("same", 0, "confirmed", "relevant");
const second = findingAssessment("same", 1, "confirmed", "relevant");
const target = (executionId: string, findingPosition: number) => ({
  executionId,
  taskId: "same",
  findingPosition,
});

it("rejects links without an owned primary, but preserves an old local duplicate", () => {
  const entries = [
    ...participant("primary", undefined, "foreign"),
    ...participant("extra", 1),
    ...participant("sibling", 2),
    feedbackEntry(
      reviewFeedbackRecord("extra", time, [
        { ...first, duplicateOf: target("sibling", 0) },
        { ...second, duplicateOf: { taskId: "same", findingPosition: 0 } },
      ]),
    ),
  ];
  const { joinedReviews } = analyzeReviewPilotSessions([entries], {});
  expect(joinedReviews[1]?.findings.map((f) => f.assessment)).toEqual([
    undefined,
    expect.objectContaining({ duplicateOf: { taskId: "same", findingPosition: 0 } }),
  ]);
});

it("does not treat a settled background execution as a collected duplicate target", () => {
  const sessionsDir = temporary("review-pending-");
  writeSessionEntries(sessionsDir, "partial.jsonl", [
    ...participant("primary"),
    ...participant("extra", 1, "owner", { delivery: "background" }),
    feedbackEntry(
      reviewFeedbackRecord("primary", time, [
        { ...first, duplicateOf: target("extra", 0) },
        second,
      ]),
    ),
  ]);
  expect(readReviewPilotReport({ sessionsDir }).tasks.assessments).toMatchObject({
    confirmed: 1,
    missing: 3,
  });
});

it("selects independent histories for reports not connected by a valid link", () => {
  const shared = [
    ...participant("primary"),
    ...participant("extra", 1),
    ...participant("other", 2),
  ];
  const result = analyzeReviewPilotSessions(
    [
      [
        ...shared,
        feedbackEntry(
          reviewFeedbackRecord("primary", time, [{ ...first, duplicateOf: target("extra", 0) }]),
        ),
      ],
      [
        ...shared,
        feedbackEntry(
          reviewFeedbackRecord("other", time, [
            second,
            { ...first, duplicateOf: target("primary", 99) },
          ]),
        ),
      ],
    ],
    {},
  );
  expect(result.tasks.assessments).toMatchObject({ confirmed: 2, missing: 4 });
  expect(result.coverage.divergentFeedbackHistories).toBe(0);
});

it("retains a correction referencing a report outside the start window without counting that report", () => {
  const later = "2026-01-02T10:00:00Z";
  const result = analyzeReviewPilotSessions(
    [
      [
        ...participant("primary"),
        ...participant("extra", 1, "owner", { startedAt: later }),
        feedbackEntry(reviewFeedbackRecord("primary", later, [first])),
        feedbackEntry(
          reviewFeedbackRecord("primary", later, [
            { ...first, correctness: "refuted", duplicateOf: target("extra", 0) },
          ]),
        ),
        feedbackEntry(reviewFeedbackRecord("extra", later, [second])),
      ],
    ],
    { until: Date.parse(later) },
  );
  expect(result.tasks.assessments).toMatchObject({ confirmed: 0, refuted: 1, missing: 1 });
  expect(result.joinedReviews).toHaveLength(1);
});

it("does not combine opposing corrections from divergent copies into one history", () => {
  const sessionsDir = temporary("review-forks-");
  const shared = [
    ...participant("primary"),
    ...participant("extra", 1),
    feedbackEntry(reviewFeedbackRecord("primary", time, [first, second])),
  ];
  writeSessionEntries(sessionsDir, "one.jsonl", [
    ...shared,
    feedbackEntry(
      reviewFeedbackRecord("primary", time, [
        { ...first, correctness: "refuted", duplicateOf: target("extra", 0) },
      ]),
    ),
  ]);
  writeSessionEntries(sessionsDir, "two.jsonl", [
    ...shared,
    feedbackEntry(
      reviewFeedbackRecord("extra", "2026-01-01T10:01:00Z", [
        { ...first, duplicateOf: target("primary", 0) },
      ]),
    ),
  ]);
  const report = readReviewPilotReport({ sessionsDir });
  expect(report.coverage.divergentFeedbackHistories).toBe(1);
  expect(report.tasks.assessments).toMatchObject({ confirmed: 3, refuted: 0, missing: 1 });
});

it.each([true, false])(
  "rebuilds one cause across identical task ids without changing local usefulness (primary first: %s)",
  (primaryFirst) => {
    const sessionsDir = temporary("review-links-");
    const primary = feedbackEntry(
      reviewFeedbackRecord("primary", time, [
        { ...first, duplicateOf: target("extra", 1) },
        second,
      ]),
    );
    const extra = feedbackEntry(
      reviewFeedbackRecord("extra", time, [
        first,
        { ...second, duplicateOf: target("sibling", 1) },
      ]),
    );
    const entries = [
      ...participant("primary"),
      ...participant("extra", 1),
      ...participant("sibling", 2),
      ...(primaryFirst ? [primary, extra] : [extra, primary]),
      feedbackEntry(reviewFeedbackRecord("sibling", time, [first, second])),
      feedbackEntry(
        reviewFeedbackRecord("sibling", time, [
          { ...second, correctness: "refuted", duplicateOf: target("primary", 0) },
        ]),
      ),
    ];
    const files = ["a.jsonl", "copy.jsonl"].map((file) =>
      writeSessionEntries(sessionsDir, file, entries),
    );
    const report = readReviewPilotReport({ sessionsDir });
    expect(report.tasks).toMatchObject({
      assessments: { confirmed: 6, missing: 0 },
      usefulness: { hits: 6 },
    });
    const { joinedReviews } = analyzeReviewPilotSessions(files.map(readReviewPilotEntries), {});
    const causes = joinedReviews.flatMap((review) =>
      review.findings.map((finding) => finding.causeKey),
    );
    expect(causes[0]).toBeDefined();
    expect(causes[3]).toBe(causes[0]);
    expect(causes[5]).toBe(causes[0]);
    expect(new Set(causes).size).toBe(4);
  },
);
