import { expect, it } from "vitest";
import { summarizePairs } from "../fix-verification-report.mjs";

const initial = {
  runId: "root",
  pairId: "a",
  scenario: "base",
  strategy: "initial",
  phase: "initial",
  parentRunId: null,
  status: "completed",
  expected: { defects: ["limit"], escalate: false },
  findings: [{ reference: "F1" }],
  reconciliation: [],
  durationMs: 200,
};
const assessment = {
  runId: "root",
  complete: true,
  reconciliation: "correct",
  findings: [{ reference: "F1", classification: "confirmed", defects: ["limit"] }],
};

function pair(pairId, verify, full) {
  const common = {
    ...initial,
    pairId,
    scenario: "fix",
    phase: "follow-up",
    parentRunId: "root",
    findings: [],
    expected: { defects: [], escalate: false },
  };
  return [
    {
      ...common,
      runId: `${pairId}-v`,
      strategy: "verify",
      outcome: "verified",
      durationMs: verify,
    },
    { ...common, runId: `${pairId}-c`, strategy: "continue", durationMs: full },
  ];
}

it("takes the median of matched differences and isolates failed costs", () => {
  const [failed, other] = pair("e", 10, 400);
  const report = summarizePairs(
    [
      initial,
      ...pair("a", 2, 1),
      ...pair("b", 10, 100),
      ...pair("c", 20, 3),
      ...pair("d", null, 0),
      { ...failed, status: "failed" },
      other,
    ],
    [assessment],
  );
  expect(report.scenarios[0]).toMatchObject({
    comparable: 4,
    excluded: [{ pairId: "e", reason: "failed" }],
    metrics: {
      durationMs: { observed: 3, missing: 1, verify: 10, continue: 3, verifyMinusContinue: 1 },
    },
  });
  expect(report.phases.find((group) => group.strategy === "verify").failures).toEqual([
    { runId: "e-v", status: "failed" },
  ]);
});

it("keeps missing judgments unknown while checking escalation independently", () => {
  const [verify, full] = pair("a", 2, 4);
  const report = summarizePairs([initial, { ...verify, outcome: "full_review_required" }, full]);
  expect(report.quality[0]).toMatchObject({
    missedDefects: null,
    unassessedFindings: 1,
    falsePositives: null,
    reconciliation: null,
  });
  expect(report.quality[1].correctEscalation).toBe(false);
  expect(report.quality[2].correctEscalation).toBeNull();
  expect(report.scenarios[0].comparable).toBe(0);
  expect(report.phases[0].misses).toMatchObject({ missing: 1, total: null });
});

it.each(["miss", "reconciliation"])(
  "excludes descendants after a predecessor %s, not the predecessor's own pair",
  (fault) => {
    const [verify, full] = pair("a", 2, 4);
    const next = pair("b", 3, 5).map((row) => ({
      ...row,
      scenario: "second",
      parentRunId: verify.runId,
    }));
    const report = summarizePairs(
      [
        ...next,
        initial,
        {
          ...verify,
          findings: initial.findings,
          expected: { defects: fault === "miss" ? ["limit"] : [], escalate: false },
        },
        full,
      ],
      [
        assessment,
        {
          runId: verify.runId,
          complete: true,
          reconciliation: fault === "miss" ? "correct" : "incorrect",
          findings: [{ reference: "F1", classification: "false-positive", defects: [] }],
        },
      ],
    );
    expect(report.quality.find((score) => score.runId === verify.runId)).toMatchObject({
      falsePositives: 1,
      missedDefects: fault === "miss" ? ["limit"] : [],
    });
    expect(report.scenarios.find((group) => group.scenario === "second").comparable).toBe(0);
    expect(report.scenarios.find((group) => group.scenario === "fix").comparable).toBe(1);
  },
);

it("exposes incomplete pairs, downgraded blockers and ambiguous counters", () => {
  const [verify, full] = pair("a", 2, 4);
  const report = summarizePairs(
    [
      { ...initial, planned: 17, verdict: "pass_with_findings" },
      { ...verify, outcome: "incomplete", ambiguous: ["cacheRead"] },
      full,
    ],
    [assessment],
  );
  expect(report.missingRows).toBe(14);
  expect(report.quality[0]).toMatchObject({
    decision: "pass_with_findings",
    correctDecision: false,
    missedBlockers: ["limit"],
  });
  expect(report.scenarios[0].comparable).toBe(0);
  expect(report.phases[1].cacheRead.ambiguous).toBe(1);
});

it("rejects ambiguous, stale and incomplete manual labels", () => {
  expect(() => summarizePairs([initial], [assessment, assessment])).toThrow(/duplicate/);
  expect(() => summarizePairs([initial], [{ ...assessment, runId: "stale" }])).toThrow(/Unknown/);
  expect(() => summarizePairs([initial], [{ ...assessment, findings: [] }])).toThrow(/Incomplete/);
  expect(() =>
    summarizePairs(
      [initial],
      [{ ...assessment, findings: [{ ...assessment.findings[0], defects: ["unknown"] }] }],
    ),
  ).toThrow(/Invalid/);
});
