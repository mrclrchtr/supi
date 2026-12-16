import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import {
  REVIEW_FEEDBACK_ENTRY_TYPE,
  type ReviewFeedbackRecord,
  type ReviewFindingAssessment,
} from "../../src/feedback/records.ts";
import type {
  ReviewPilotCompletionRecord,
  ReviewPilotRecoveryObservation,
  ReviewPilotStartRecord,
  ReviewPilotTaskObservation,
} from "../../src/pilot/records.ts";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import { analyzeReviewPilotSessions } from "../../src/pilot/report-metrics.ts";
import type { ReviewThinkingLevel } from "../../src/thinking.ts";
import type { ReviewMode } from "../../src/types.ts";
import { pilotEntry, savedReviewRecords } from "../helpers/review-pilot.ts";

type FindingSpec = {
  blocksAcceptance?: boolean;
  impact?: "low" | "medium" | "high";
  effort?: "small" | "medium" | "large";
  confidence?: number;
};

function expectedVerdict(
  blocking: number,
  criteriaCoverage: "complete" | "incomplete",
  total: number,
): ReviewPilotTaskObservation["verdict"] {
  if (blocking > 0) return "issues";
  if (criteriaCoverage === "incomplete" && total > 0) return "incomplete";
  return total > 0 ? "pass_with_findings" : "pass";
}

function findingsOf(specs: readonly FindingSpec[]) {
  const findings = specs.map((finding, position) => ({
    position,
    blocksAcceptance: finding.blocksAcceptance ?? false,
    impact: finding.impact ?? "low",
    effort: finding.effort ?? "small",
    confidence: finding.confidence ?? 0.8,
  }));
  const byImpact = { low: 0, medium: 0, high: 0 };
  let blocking = 0;
  for (const finding of findings) {
    byImpact[finding.impact]++;
    if (finding.blocksAcceptance) blocking++;
  }
  return {
    findings,
    findingCounts: {
      total: findings.length,
      blocking,
      nonBlocking: findings.length - blocking,
      byImpact,
    },
    blocking,
  };
}

function taskObservation(spec: {
  taskId: string;
  profile: string | null;
  mode?: ReviewMode;
  findings?: readonly FindingSpec[];
  criteriaCoverage?: "complete" | "incomplete";
  modelId?: string;
  requestedThinkingLevel?: ReviewThinkingLevel;
  effectiveThinkingLevel?: ModelThinkingLevel;
  recovery?: ReviewPilotRecoveryObservation;
}): ReviewPilotTaskObservation {
  const { findings, findingCounts, blocking } = findingsOf(spec.findings ?? []);
  const criteriaCoverage = spec.criteriaCoverage ?? "complete";
  return {
    taskId: spec.taskId,
    mode: spec.mode ?? "change",
    profile: spec.profile,
    status: "completed",
    durationMs: 1_000,
    modelId: spec.modelId ?? "test/model",
    requestedThinkingLevel: spec.requestedThinkingLevel ?? "max",
    effectiveThinkingLevel: spec.effectiveThinkingLevel ?? "high",
    verdict: expectedVerdict(blocking, criteriaCoverage, findings.length),
    criteriaCoverage,
    findingCounts,
    findings,
    ...(spec.recovery ? { recovery: spec.recovery } : {}),
  };
}

function reviewRecords(options: {
  executionId: string;
  startedAt: string;
  durationMs?: number;
  projectKey?: string;
  delivery?: "foreground" | "background";
  changeSize?: { files: number; additions: number; deletions: number };
  reviewer?: {
    modelId?: string;
    requestedThinkingLevel?: ReviewThinkingLevel;
    effectiveThinkingLevel?: ModelThinkingLevel;
  };
  tasks: readonly ReviewPilotTaskObservation[];
}): [ReviewPilotStartRecord, ReviewPilotCompletionRecord] {
  return savedReviewRecords({
    executionId: options.executionId,
    startedAt: options.startedAt,
    durationMs: options.durationMs ?? 5_000,
    ...(options.projectKey ? { projectKey: options.projectKey } : {}),
    ...(options.delivery ? { delivery: options.delivery } : {}),
    ...(options.changeSize ? { changeSize: options.changeSize } : {}),
    reviewer: {
      modelId: options.reviewer?.modelId ?? "test/model",
      requestedThinkingLevel: options.reviewer?.requestedThinkingLevel ?? "max",
      effectiveThinkingLevel: options.reviewer?.effectiveThinkingLevel ?? "high",
    },
    tasks: options.tasks,
  });
}

function assessment(
  taskId: string,
  findingPosition: number,
  correctness: ReviewFindingAssessment["correctness"],
  relevance: ReviewFindingAssessment["relevance"],
): ReviewFindingAssessment {
  return { taskId, findingPosition, correctness, relevance };
}

function withDuplicate(
  finding: ReviewFindingAssessment,
  duplicateOf: NonNullable<ReviewFindingAssessment["duplicateOf"]>,
): ReviewFindingAssessment {
  return { ...finding, duplicateOf };
}

function feedbackRecord(
  executionId: string,
  recordedAt: string,
  assessments: readonly ReviewFindingAssessment[],
  assessingModelId?: string,
): ReviewFeedbackRecord {
  return {
    version: 1,
    kind: "review-feedback",
    executionId,
    recordedAt,
    ...(assessingModelId ? { assessingModelId } : {}),
    assessments: [...assessments],
  };
}

let feedbackEntryId = 0;

function feedbackEntry(
  record: ReviewFeedbackRecord,
  options: { id?: string; parentId?: string | null } = {},
): unknown {
  return {
    type: "custom",
    id: options.id ?? `feedback-${++feedbackEntryId}`,
    parentId: options.parentId ?? null,
    timestamp: record.recordedAt,
    customType: REVIEW_FEEDBACK_ENTRY_TYPE,
    data: record,
  };
}

function historyEntry(
  record: ReviewPilotStartRecord | ReviewPilotCompletionRecord | ReviewFeedbackRecord,
  id: string,
  parentId: string | null,
): unknown {
  if (record.kind === "review-feedback") return feedbackEntry(record, { id, parentId });
  return { ...(pilotEntry(record) as Record<string, unknown>), id, parentId };
}

function writeSessionFile(dir: string, relativePath: string, entries: readonly unknown[]): string {
  const file = join(dir, relativePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, entries.map((entry) => JSON.stringify(entry)).join("\n"));
  return file;
}

describe("Review pilot saved assessment report", () => {
  const cleanup: string[] = [];

  afterEach(() => {
    for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function tempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    cleanup.push(dir);
    return dir;
  }

  it("joins assessments per finding into totals, comparison groups and internal handoff data", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [workedStart, workedCompletion] = reviewRecords({
      executionId: "exec-worked",
      startedAt: "2026-12-01T10:00:00.000Z",
      durationMs: 30_000,
      projectKey: "project-worked",
      changeSize: { files: 2, additions: 5, deletions: 1 },
      tasks: [
        taskObservation({
          taskId: "standards",
          profile: "standards",
          findings: [
            { blocksAcceptance: true, impact: "high" },
            { blocksAcceptance: false, impact: "low" },
          ],
        }),
        taskObservation({
          taskId: "states",
          profile: "states",
          findings: [{ blocksAcceptance: true, impact: "high" }],
        }),
      ],
    });
    const [cleanStart, cleanCompletion] = reviewRecords({
      executionId: "exec-clean",
      startedAt: "2026-12-01T11:00:00.000Z",
      durationMs: 10_000,
      projectKey: "project-clean",
      delivery: "background",
      tasks: [taskObservation({ taskId: "clean", profile: null, mode: "state" })],
    });
    const [unassessedStart, unassessedCompletion] = reviewRecords({
      executionId: "exec-unassessed",
      startedAt: "2026-12-01T12:00:00.000Z",
      durationMs: 20_000,
      projectKey: "project-unassessed",
      changeSize: { files: 1, additions: 2, deletions: 0 },
      tasks: [
        taskObservation({
          taskId: "standards",
          profile: "standards",
          findings: [
            { blocksAcceptance: false, impact: "medium" },
            { blocksAcceptance: true, impact: "high" },
          ],
        }),
      ],
    });
    const feedback = feedbackRecord(
      "exec-worked",
      "2026-12-01T10:05:00.000Z",
      [
        withDuplicate(assessment("standards", 0, "confirmed", "relevant"), {
          taskId: "states",
          findingPosition: 0,
        }),
        assessment("standards", 1, "refuted", "relevant"),
        assessment("states", 0, "confirmed", "relevant"),
      ],
      "judge/model-a",
    );
    const entries = [
      pilotEntry(workedStart),
      pilotEntry(workedCompletion),
      pilotEntry(cleanStart),
      pilotEntry(cleanCompletion),
      pilotEntry(unassessedStart),
      pilotEntry(unassessedCompletion),
      feedbackEntry(feedback),
    ];
    writeSessionFile(sessionsDir, "history/session.jsonl", entries);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.tasks.total).toBe(4);
    expect(report.tasks.assessments).toEqual({
      reported: 5,
      confirmed: 2,
      refuted: 1,
      uncertain: 0,
      unverified: 0,
      missing: 2,
      coverage: { numerator: 3, denominator: 5, rate: 3 / 5 },
      decisiveCoverage: { numerator: 3, denominator: 5, rate: 3 / 5 },
      confirmationRate: { numerator: 2, denominator: 3, rate: 2 / 3 },
    });
    expect(report.tasks.context).toEqual({
      requestedThinkingLevels: { max: 4 },
      projects: {
        "project-clean": 1,
        "project-unassessed": 1,
        "project-worked": 1,
      },
      deliveries: { background: 1, foreground: 2 },
      changeSizes: { reviews: 2, files: 3, additions: 7, deletions: 1 },
      assessingModels: { "judge/model-a": 3 },
    });
    const standards = report.tasks.comparisons.find(
      (group) =>
        group.comparison.modelId === "test/model" &&
        group.comparison.effectiveThinkingLevel === "high" &&
        group.comparison.profile === "standards" &&
        group.comparison.mode === "change",
    );
    expect(standards).toMatchObject({
      total: 2,
      assessments: {
        reported: 4,
        confirmed: 1,
        refuted: 1,
        uncertain: 0,
        unverified: 0,
        missing: 2,
        coverage: { numerator: 2, denominator: 4, rate: 1 / 2 },
        decisiveCoverage: { numerator: 2, denominator: 4, rate: 1 / 2 },
        confirmationRate: { numerator: 1, denominator: 2, rate: 1 / 2 },
      },
      context: {
        requestedThinkingLevels: { max: 2 },
        projects: { "project-unassessed": 1, "project-worked": 1 },
        deliveries: { foreground: 2 },
        changeSizes: { reviews: 2, files: 3, additions: 7, deletions: 1 },
        assessingModels: { "judge/model-a": 2 },
      },
    });
    const states = report.tasks.comparisons.find(
      (group) => group.comparison.profile === "states" && group.comparison.mode === "change",
    );
    expect(states).toMatchObject({
      total: 1,
      assessments: {
        reported: 1,
        confirmed: 1,
        refuted: 0,
        uncertain: 0,
        unverified: 0,
        missing: 0,
        coverage: { numerator: 1, denominator: 1, rate: 1 },
        decisiveCoverage: { numerator: 1, denominator: 1, rate: 1 },
        confirmationRate: { numerator: 1, denominator: 1, rate: 1 },
      },
      context: {
        assessingModels: { "judge/model-a": 1 },
        changeSizes: { reviews: 1, files: 2, additions: 5, deletions: 1 },
      },
    });
    const clean = report.tasks.comparisons.find(
      (group) => group.comparison.mode === "state" && group.comparison.profile === null,
    );
    expect(clean).toMatchObject({
      total: 1,
      assessments: {
        reported: 0,
        confirmed: 0,
        refuted: 0,
        uncertain: 0,
        unverified: 0,
        missing: 0,
        coverage: { numerator: 0, denominator: 0, rate: null },
        decisiveCoverage: { numerator: 0, denominator: 0, rate: null },
        confirmationRate: { numerator: 0, denominator: 0, rate: null },
      },
      context: {
        requestedThinkingLevels: { max: 1 },
        projects: { "project-clean": 1 },
        deliveries: { background: 1 },
        changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
        assessingModels: {},
      },
    });

    const analysis = analyzeReviewPilotSessions([entries], {});
    expect(analysis.joinedReviews).toHaveLength(3);
    const worked = analysis.joinedReviews.find((review) => review.executionId === "exec-worked");
    expect(worked?.findings).toEqual([
      {
        taskId: "standards",
        findingPosition: 0,
        comparison: {
          modelId: "test/model",
          effectiveThinkingLevel: "high",
          profile: "standards",
          mode: "change",
          recovery: "none",
        },
        assessment: {
          correctness: "confirmed",
          relevance: "relevant",
          duplicateOf: { taskId: "states", findingPosition: 0 },
          assessingModelId: "judge/model-a",
        },
      },
      {
        taskId: "standards",
        findingPosition: 1,
        comparison: {
          modelId: "test/model",
          effectiveThinkingLevel: "high",
          profile: "standards",
          mode: "change",
          recovery: "none",
        },
        assessment: {
          correctness: "refuted",
          relevance: "relevant",
          assessingModelId: "judge/model-a",
        },
      },
      {
        taskId: "states",
        findingPosition: 0,
        comparison: {
          modelId: "test/model",
          effectiveThinkingLevel: "high",
          profile: "states",
          mode: "change",
          recovery: "none",
        },
        assessment: {
          correctness: "confirmed",
          relevance: "relevant",
          assessingModelId: "judge/model-a",
        },
      },
    ]);
    const cleanReview = analysis.joinedReviews.find(
      (review) => review.executionId === "exec-clean",
    );
    expect(cleanReview?.findings).toEqual([]);
    const unassessed = analysis.joinedReviews.find(
      (review) => review.executionId === "exec-unassessed",
    );
    expect(unassessed?.findings).toHaveLength(2);
    expect(unassessed?.findings.every((finding) => finding.assessment === undefined)).toBe(true);
  });

  it("counts all four judgments and missing assessments separately, including incomplete criteria", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [start, completion] = reviewRecords({
      executionId: "exec-judgments",
      startedAt: "2026-12-02T10:00:00.000Z",
      projectKey: "project-judgments",
      tasks: [
        taskObservation({
          taskId: "criteria",
          profile: "criteria",
          criteriaCoverage: "incomplete",
          findings: [
            { impact: "low" },
            { impact: "low" },
            { impact: "low" },
            { impact: "low" },
            { impact: "low" },
          ],
        }),
      ],
    });
    const feedback = feedbackRecord(
      "exec-judgments",
      "2026-12-02T10:05:00.000Z",
      [
        assessment("criteria", 0, "confirmed", "relevant"),
        assessment("criteria", 1, "refuted", "relevant"),
        assessment("criteria", 2, "uncertain", "unknown"),
        assessment("criteria", 3, "unverified", "unknown"),
      ],
      "judge/model-b",
    );
    writeSessionFile(sessionsDir, "judgments/session.jsonl", [
      pilotEntry(start),
      pilotEntry(completion),
      feedbackEntry(feedback),
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.tasks.outcomes.incomplete).toBe(1);
    expect(report.tasks.assessments).toEqual({
      reported: 5,
      confirmed: 1,
      refuted: 1,
      uncertain: 1,
      unverified: 1,
      missing: 1,
      coverage: { numerator: 4, denominator: 5, rate: 4 / 5 },
      decisiveCoverage: { numerator: 2, denominator: 5, rate: 2 / 5 },
      confirmationRate: { numerator: 1, denominator: 2, rate: 1 / 2 },
    });
    expect(report.tasks.context.assessingModels).toEqual({ "judge/model-b": 4 });
    expect(report.tasks.comparisons[0]?.assessments).toEqual(report.tasks.assessments);
  });

  it("reports unavailable rates for zero denominators and keeps unverified distinct from missing", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [unverifiedStart, unverifiedCompletion] = reviewRecords({
      executionId: "exec-unverified",
      startedAt: "2026-12-02T10:00:00.000Z",
      projectKey: "project-unverified",
      reviewer: { modelId: "test/a", requestedThinkingLevel: "high" },
      tasks: [
        taskObservation({
          taskId: "change",
          profile: "p",
          modelId: "test/a",
          requestedThinkingLevel: "high",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const [unassessedStart, unassessedCompletion] = reviewRecords({
      executionId: "exec-unassessed",
      startedAt: "2026-12-02T11:00:00.000Z",
      projectKey: "project-unassessed",
      reviewer: {
        modelId: "test/b",
        requestedThinkingLevel: "low",
        effectiveThinkingLevel: "low",
      },
      tasks: [
        taskObservation({
          taskId: "state",
          profile: "q",
          mode: "state",
          modelId: "test/b",
          requestedThinkingLevel: "low",
          effectiveThinkingLevel: "low",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    writeSessionFile(sessionsDir, "rates/session.jsonl", [
      pilotEntry(unverifiedStart),
      pilotEntry(unverifiedCompletion),
      feedbackEntry(
        feedbackRecord("exec-unverified", "2026-12-02T10:05:00.000Z", [
          assessment("change", 0, "unverified", "unknown"),
        ]),
      ),
      pilotEntry(unassessedStart),
      pilotEntry(unassessedCompletion),
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.tasks.assessments).toEqual({
      reported: 2,
      confirmed: 0,
      refuted: 0,
      uncertain: 0,
      unverified: 1,
      missing: 1,
      coverage: { numerator: 1, denominator: 2, rate: 1 / 2 },
      decisiveCoverage: { numerator: 0, denominator: 2, rate: 0 },
      confirmationRate: { numerator: 0, denominator: 0, rate: null },
    });
    expect(report.tasks.context.assessingModels).toEqual({ unknown: 1 });
    const unverified = report.tasks.comparisons.find(
      (group) => group.comparison.modelId === "test/a",
    );
    expect(unverified?.assessments).toEqual({
      reported: 1,
      confirmed: 0,
      refuted: 0,
      uncertain: 0,
      unverified: 1,
      missing: 0,
      coverage: { numerator: 1, denominator: 1, rate: 1 },
      decisiveCoverage: { numerator: 0, denominator: 1, rate: 0 },
      confirmationRate: { numerator: 0, denominator: 0, rate: null },
    });
    const unassessed = report.tasks.comparisons.find(
      (group) => group.comparison.modelId === "test/b",
    );
    expect(unassessed?.assessments).toEqual({
      reported: 1,
      confirmed: 0,
      refuted: 0,
      uncertain: 0,
      unverified: 0,
      missing: 1,
      coverage: { numerator: 0, denominator: 1, rate: 0 },
      decisiveCoverage: { numerator: 0, denominator: 1, rate: 0 },
      confirmationRate: { numerator: 0, denominator: 0, rate: null },
    });
  });

  it("applies the latest valid correction without erasing unmentioned findings or duplicating copied and forked histories", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [start, completion] = reviewRecords({
      executionId: "exec-corrections",
      startedAt: "2026-12-03T10:00:00.000Z",
      projectKey: "project-corrections",
      tasks: [
        taskObservation({
          taskId: "alpha",
          profile: "standards",
          findings: [{ blocksAcceptance: true, impact: "high" }, { impact: "low" }],
        }),
      ],
    });
    const first = feedbackRecord(
      "exec-corrections",
      "2026-12-03T10:01:00.000Z",
      [
        assessment("alpha", 0, "confirmed", "relevant"),
        assessment("alpha", 1, "uncertain", "unknown"),
      ],
      "judge/a",
    );
    const second = feedbackRecord(
      "exec-corrections",
      "2026-12-03T10:02:00.000Z",
      [assessment("alpha", 0, "refuted", "relevant")],
      "judge/b",
    );
    const third = feedbackRecord(
      "exec-corrections",
      "2026-12-03T10:03:00.000Z",
      [assessment("alpha", 1, "confirmed", "relevant")],
      "judge/a",
    );
    const invalidLink = feedbackRecord(
      "exec-corrections",
      "2026-12-03T10:04:00.000Z",
      [
        withDuplicate(assessment("alpha", 0, "confirmed", "relevant"), {
          taskId: "ghost",
          findingPosition: 0,
        }),
      ],
      "judge/c",
    );
    const malformed = {
      type: "custom",
      id: "malformed-feedback",
      parentId: null,
      timestamp: "2026-12-03T10:05:00.000Z",
      customType: REVIEW_FEEDBACK_ENTRY_TYPE,
      data: { version: 2, kind: "review-feedback", executionId: "exec-corrections" },
    };
    const forkCorrection = feedbackRecord(
      "exec-corrections",
      "2026-12-03T10:06:00.000Z",
      [assessment("alpha", 1, "refuted", "relevant")],
      "judge/fork",
    );
    const entries = [
      pilotEntry(start),
      pilotEntry(completion),
      feedbackEntry(first),
      feedbackEntry(second),
      feedbackEntry(third),
      feedbackEntry(invalidLink),
      malformed,
    ];
    const forkEntries = [
      pilotEntry(start),
      pilotEntry(completion),
      feedbackEntry(first),
      feedbackEntry(forkCorrection),
    ];
    writeSessionFile(sessionsDir, "original/session.jsonl", entries);
    writeSessionFile(sessionsDir, "copy/session.jsonl", entries);
    writeSessionFile(sessionsDir, "older/session.jsonl", [
      pilotEntry(start),
      pilotEntry(completion),
      feedbackEntry(first),
    ]);
    writeSessionFile(sessionsDir, "fork/session.jsonl", forkEntries);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.coverage).toMatchObject({
      records: 8,
      invalidRecords: 0,
      duplicatesSkipped: 6,
    });
    expect(report.tasks.assessments).toEqual({
      reported: 2,
      confirmed: 1,
      refuted: 1,
      uncertain: 0,
      unverified: 0,
      missing: 0,
      coverage: { numerator: 2, denominator: 2, rate: 1 },
      decisiveCoverage: { numerator: 2, denominator: 2, rate: 1 },
      confirmationRate: { numerator: 1, denominator: 2, rate: 1 / 2 },
    });
    expect(report.tasks.context.assessingModels).toEqual({ "judge/a": 1, "judge/fork": 1 });

    const analysis = analyzeReviewPilotSessions(
      [
        entries,
        entries,
        [pilotEntry(start), pilotEntry(completion), feedbackEntry(first)],
        forkEntries,
      ],
      {},
    );
    expect(analysis.joinedReviews).toHaveLength(1);
    expect(analysis.joinedReviews[0]?.findings.map((finding) => finding.assessment)).toEqual([
      {
        correctness: "confirmed",
        relevance: "relevant",
        assessingModelId: "judge/a",
      },
      {
        correctness: "refuted",
        relevance: "relevant",
        assessingModelId: "judge/fork",
      },
    ]);
    expect(JSON.stringify(report)).not.toContain("ghost");
    expect(JSON.stringify(report)).not.toContain("judge/c");
  });

  it("keeps unrelated session branches and histories isolated from the owning Review", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [start, completion] = reviewRecords({
      executionId: "exec-branch",
      startedAt: "2026-12-03T11:00:00.000Z",
      projectKey: "project-branch",
      tasks: [
        taskObservation({
          taskId: "beta",
          profile: "standards",
          findings: [{ impact: "low" }, { impact: "medium" }],
        }),
      ],
    });
    const branchA = feedbackRecord(
      "exec-branch",
      "2026-12-03T11:10:00.000Z",
      [assessment("beta", 0, "confirmed", "relevant")],
      "judge/a",
    );
    const branchBFirst = feedbackRecord(
      "exec-branch",
      "2026-12-03T11:20:00.000Z",
      [assessment("beta", 1, "confirmed", "relevant")],
      "judge/a",
    );
    const branchBSecond = feedbackRecord(
      "exec-branch",
      "2026-12-03T11:30:00.000Z",
      [assessment("beta", 1, "refuted", "relevant")],
      "judge/b",
    );
    const foreign = feedbackRecord(
      "exec-branch",
      "2026-12-03T11:40:00.000Z",
      [
        assessment("beta", 0, "confirmed", "relevant"),
        assessment("beta", 1, "confirmed", "relevant"),
      ],
      "judge/c",
    );
    const entries = [
      historyEntry(start, "start", null),
      historyEntry(completion, "complete", "start"),
      historyEntry(branchA, "branch-a", "complete"),
      historyEntry(branchBFirst, "branch-b1", "complete"),
      historyEntry(branchBSecond, "branch-b2", "branch-b1"),
      historyEntry(foreign, "foreign", null),
    ];
    writeSessionFile(sessionsDir, "branch/session.jsonl", entries);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.tasks.assessments).toEqual({
      reported: 2,
      confirmed: 0,
      refuted: 1,
      uncertain: 0,
      unverified: 0,
      missing: 1,
      coverage: { numerator: 1, denominator: 2, rate: 1 / 2 },
      decisiveCoverage: { numerator: 1, denominator: 2, rate: 1 / 2 },
      confirmationRate: { numerator: 0, denominator: 1, rate: 0 },
    });
    expect(report.tasks.context.assessingModels).toEqual({ "judge/b": 1 });
    const analysis = analyzeReviewPilotSessions([entries], {});
    expect(analysis.joinedReviews[0]?.findings).toMatchObject([
      { findingPosition: 0 },
      {
        findingPosition: 1,
        assessment: {
          correctness: "refuted",
          relevance: "relevant",
          assessingModelId: "judge/b",
        },
      },
    ]);
    expect(analysis.joinedReviews[0]?.findings[0]?.assessment).toBeUndefined();
  });

  it("preserves time-window selection, session ownership and legacy sessions without evidence", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [inStart, inCompletion] = reviewRecords({
      executionId: "exec-in-window",
      startedAt: "2026-12-02T10:00:00.000Z",
      projectKey: "project-in",
      tasks: [
        taskObservation({
          taskId: "alpha",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const [outStart, outCompletion] = reviewRecords({
      executionId: "exec-outside-window",
      startedAt: "2026-11-01T10:00:00.000Z",
      projectKey: "project-out",
      tasks: [
        taskObservation({
          taskId: "alpha",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const outFeedback = feedbackRecord(
      "exec-outside-window",
      "2026-11-01T10:05:00.000Z",
      [assessment("alpha", 0, "confirmed", "relevant")],
      "judge/a",
    );
    const foreignFeedback = feedbackRecord(
      "exec-in-window",
      "2026-12-02T10:05:00.000Z",
      [assessment("alpha", 0, "confirmed", "relevant")],
      "judge/b",
    );
    writeSessionFile(sessionsDir, "in/session.jsonl", [
      {
        type: "message",
        id: "secret-message",
        parentId: null,
        timestamp: "2026-12-02T09:59:00.000Z",
        message: { role: "user", content: "SECRET INSTRUCTION", timestamp: 1 },
      },
      pilotEntry(inStart),
      pilotEntry(inCompletion),
    ]);
    writeSessionFile(sessionsDir, "out/session.jsonl", [
      pilotEntry(outStart),
      pilotEntry(outCompletion),
      feedbackEntry(outFeedback),
    ]);
    writeSessionFile(sessionsDir, "foreign/session.jsonl", [feedbackEntry(foreignFeedback)]);
    writeSessionFile(sessionsDir, "legacy/session.jsonl", [
      {
        type: "message",
        id: "legacy-message",
        parentId: null,
        timestamp: "2025-01-01T00:00:00.000Z",
        message: { role: "user", content: "SECRET LEGACY", timestamp: 1 },
      },
    ]);

    const report = readReviewPilotReport({
      sessionsDir,
      since: Date.parse("2026-12-01T00:00:00.000Z"),
      until: Date.parse("2027-01-01T00:00:00.000Z"),
    });

    expect(report.sessions).toEqual({ scanned: 4, withRecords: 1 });
    expect(report.coverage).toMatchObject({ outsideWindow: 2, records: 4 });
    expect(report.tasks.assessments).toEqual({
      reported: 1,
      confirmed: 0,
      refuted: 0,
      uncertain: 0,
      unverified: 0,
      missing: 1,
      coverage: { numerator: 0, denominator: 1, rate: 0 },
      decisiveCoverage: { numerator: 0, denominator: 1, rate: 0 },
      confirmationRate: { numerator: 0, denominator: 0, rate: null },
    });
    expect(report.tasks.context.assessingModels).toEqual({});
    const json = JSON.stringify(report);
    expect(json).not.toContain("SECRET");
    expect(json).not.toContain("exec-in-window");
    expect(json).not.toContain("exec-outside-window");
  });

  it("keeps recovery comparison groups and assessment context separate", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [start, completion] = reviewRecords({
      executionId: "exec-recovery",
      startedAt: "2026-12-04T10:00:00.000Z",
      projectKey: "project-recovery",
      tasks: [
        taskObservation({
          taskId: "recovered",
          profile: "standards",
          findings: [{ impact: "low" }],
          recovery: {
            status: "succeeded",
            attempts: [
              {
                kind: "submission-recovery",
                modelId: "test/model",
                outcome: "submitted",
              },
            ],
          },
        }),
        taskObservation({
          taskId: "ordinary",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const feedback = feedbackRecord(
      "exec-recovery",
      "2026-12-04T10:05:00.000Z",
      [
        assessment("recovered", 0, "confirmed", "relevant"),
        assessment("ordinary", 0, "refuted", "relevant"),
      ],
      "judge/a",
    );
    writeSessionFile(sessionsDir, "recovery/session.jsonl", [
      pilotEntry(start),
      pilotEntry(completion),
      feedbackEntry(feedback),
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.recovery).toMatchObject({
      tasks: 2,
      attempted: 1,
      incidence: { numerator: 1, denominator: 2, rate: 1 / 2 },
    });
    const attempted = report.tasks.comparisons.find(
      (group) => group.comparison.recovery === "attempted",
    );
    const ordinary = report.tasks.comparisons.find((group) => group.comparison.recovery === "none");
    expect(attempted?.assessments).toMatchObject({
      reported: 1,
      confirmed: 1,
      refuted: 0,
      missing: 0,
      confirmationRate: { numerator: 1, denominator: 1, rate: 1 },
    });
    expect(attempted?.context.assessingModels).toEqual({ "judge/a": 1 });
    expect(ordinary?.assessments).toMatchObject({
      reported: 1,
      confirmed: 0,
      refuted: 1,
      missing: 0,
      confirmationRate: { numerator: 0, denominator: 1, rate: 0 },
    });
    expect(ordinary?.context.assessingModels).toEqual({ "judge/a": 1 });
    expect(report.tasks.assessments).toMatchObject({
      reported: 2,
      confirmed: 1,
      refuted: 1,
      confirmationRate: { numerator: 1, denominator: 2, rate: 1 / 2 },
    });
  });
});
