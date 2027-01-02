import { describe, expect, it } from "vitest";
import { REVIEW_FEEDBACK_ENTRY_TYPE } from "../../src/feedback/records.ts";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import { analyzeReviewPilotSessions } from "../../src/pilot/report-metrics.ts";
import {
  findingAssessment as assessment,
  feedbackEntry,
  reviewFeedbackRecord as feedbackRecord,
  pilotHistoryEntry as historyEntry,
  pilotEntry,
  pilotReviewRecords as reviewRecords,
  pilotTaskObservation as taskObservation,
  temporaryDirectories,
  withDuplicateOf as withDuplicate,
  writeSessionEntries as writeSessionFile,
} from "../helpers/review-pilot.ts";

describe("Review pilot saved assessment report", () => {
  const tempDir = temporaryDirectories();

  it("counts reuse from the first complete collection unless explicit feedback supersedes it", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const executionId = "exec-verify";
    const { verdict: _verdict, ...task } = taskObservation({
      taskId: "alpha",
      profile: "standards",
      findings: [{ impact: "low" }, { impact: "low" }, { impact: "low" }],
    });
    const [start, completion] = reviewRecords({
      executionId,
      delivery: "background",
      startedAt: "2026-12-01T10:00:00.000Z",
      tasks: [{ ...task, verificationOutcome: "verified" }],
    });
    function collection(complete: boolean, positions: number[]) {
      const result = {
        ...task,
        assessment: "verification",
        reusedAssessments: positions.map((findingPosition) => ({
          findingPosition,
          sourceExecutionId: "exec-original",
          sourceReference: `F${findingPosition + 1}`,
          sourcePosition: findingPosition,
        })),
      };
      return {
        type: "message",
        message: {
          role: "toolResult",
          toolName: "agent_result",
          details: { kind: "review-batch", executionId, complete, results: [result] },
        },
      };
    }
    writeSessionFile(sessionsDir, "verify/session.jsonl", [
      pilotEntry(start),
      pilotEntry(completion),
      collection(false, [2]),
      collection(true, [0, 1]),
      collection(true, []),
      feedbackEntry(
        feedbackRecord(executionId, "2026-12-01T10:05:00.000Z", [
          assessment("alpha", 1, "refuted", "unknown"),
        ]),
      ),
    ]);

    const { tasks } = readReviewPilotReport({ sessionsDir });
    expect(tasks.assessments).toMatchObject({
      reported: 3,
      refuted: 1,
      reused: 1,
      missing: 1,
      coverage: { numerator: 1, denominator: 3 },
    });
    expect(tasks.comparisons[0]?.assessments).toEqual(tasks.assessments);
    expect(tasks.context.assessingModels).toEqual({ unknown: 1 });
  });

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
      divergentFeedbackHistories: 1,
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
    expect(report.tasks.context.assessingModels).toEqual({ "judge/a": 1, "judge/b": 1 });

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
        correctness: "refuted",
        relevance: "relevant",
        assessingModelId: "judge/b",
      },
      {
        correctness: "confirmed",
        relevance: "relevant",
        assessingModelId: "judge/a",
      },
    ]);
    expect(JSON.stringify(report)).not.toContain("ghost");
    expect(JSON.stringify(report)).not.toContain("judge/c");
    expect(JSON.stringify(report)).not.toContain("judge/fork");
  });

  it("applies descendant corrections in branch order despite non-monotonic timestamps and collapses copies", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [start, completion] = reviewRecords({
      executionId: "exec-order",
      startedAt: "2026-12-03T12:00:00.000Z",
      projectKey: "project-order",
      tasks: [
        taskObservation({
          taskId: "alpha",
          profile: "standards",
          findings: [{ impact: "low" }, { impact: "low" }],
        }),
      ],
    });
    const stale = feedbackRecord(
      "exec-order",
      "2026-12-03T12:10:00.000Z",
      [
        assessment("alpha", 0, "confirmed", "relevant"),
        assessment("alpha", 1, "uncertain", "unknown"),
      ],
      "judge/a",
    );
    const correction = feedbackRecord(
      "exec-order",
      "2026-12-03T12:01:00.000Z",
      [assessment("alpha", 0, "refuted", "relevant")],
      "judge/b",
    );
    const entries = [
      pilotEntry(start),
      pilotEntry(completion),
      feedbackEntry(stale),
      feedbackEntry(correction),
    ];
    writeSessionFile(sessionsDir, "order/session.jsonl", entries);
    const linked = entries.map((entry, index) => ({
      ...(entry as object),
      id: String(index),
      parentId: index ? String(index - 1) : null,
    }));
    writeSessionFile(sessionsDir, "order-copy/session.jsonl", [
      linked[0],
      linked[1],
      linked[3],
      linked[2],
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.coverage).toMatchObject({ records: 4, divergentFeedbackHistories: 0 });
    expect(report.tasks.assessments).toEqual({
      reported: 2,
      confirmed: 0,
      refuted: 1,
      uncertain: 1,
      unverified: 0,
      missing: 0,
      coverage: { numerator: 2, denominator: 2, rate: 1 },
      decisiveCoverage: { numerator: 1, denominator: 2, rate: 1 / 2 },
      confirmationRate: { numerator: 0, denominator: 1, rate: 0 },
    });
    expect(report.tasks.context.assessingModels).toEqual({ "judge/a": 1, "judge/b": 1 });
  });

  it("selects the longest competing feedback history and reports divergence without merging siblings", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [start, completion] = reviewRecords({
      executionId: "exec-sibling",
      startedAt: "2026-12-03T13:00:00.000Z",
      projectKey: "project-sibling",
      tasks: [
        taskObservation({
          taskId: "beta",
          profile: "standards",
          findings: [{ impact: "low" }, { impact: "medium" }],
        }),
      ],
    });
    const short = feedbackRecord(
      "exec-sibling",
      "2026-12-03T14:00:00.000Z",
      [
        assessment("beta", 0, "confirmed", "relevant"),
        assessment("beta", 1, "confirmed", "relevant"),
      ],
      "judge/short",
    );
    const longFirst = feedbackRecord(
      "exec-sibling",
      "2026-12-03T13:20:00.000Z",
      [
        assessment("beta", 0, "confirmed", "relevant"),
        assessment("beta", 1, "uncertain", "unknown"),
      ],
      "judge/long-a",
    );
    const longSecond = feedbackRecord(
      "exec-sibling",
      "2026-12-03T13:21:00.000Z",
      [assessment("beta", 1, "refuted", "relevant")],
      "judge/long-b",
    );
    writeSessionFile(sessionsDir, "short/session.jsonl", [
      pilotEntry(start),
      pilotEntry(completion),
      feedbackEntry(short),
    ]);
    writeSessionFile(sessionsDir, "long/session.jsonl", [
      pilotEntry(start),
      pilotEntry(completion),
      feedbackEntry(longFirst),
      feedbackEntry(longSecond),
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.coverage).toMatchObject({ divergentFeedbackHistories: 1 });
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
    expect(report.tasks.context.assessingModels).toEqual({
      "judge/long-a": 1,
      "judge/long-b": 1,
    });
    expect(JSON.stringify(report)).not.toContain("judge/short");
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
    expect(report.coverage.divergentFeedbackHistories).toBe(1);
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

  it("counts one distinct relevant problem across linked duplicate tasks and clean complete Reviews", () => {
    const sessionsDir = tempDir("supi-review-usefulness-");
    const [workedStart, workedCompletion] = reviewRecords({
      executionId: "exec-worked-yield",
      startedAt: "2026-12-10T10:00:00.000Z",
      projectKey: "project-worked-yield",
      tasks: [
        taskObservation({
          taskId: "standards",
          profile: "standards",
          findings: [{ blocksAcceptance: true, impact: "high" }, { impact: "low" }],
        }),
        taskObservation({
          taskId: "states",
          profile: "states",
          findings: [{ blocksAcceptance: true, impact: "high" }],
        }),
      ],
    });
    const [cleanStart, cleanCompletion] = reviewRecords({
      executionId: "exec-clean-yield",
      startedAt: "2026-12-10T11:00:00.000Z",
      projectKey: "project-clean-yield",
      tasks: [taskObservation({ taskId: "clean", profile: "standards" })],
    });
    const feedback = feedbackRecord(
      "exec-worked-yield",
      "2026-12-10T10:05:00.000Z",
      [
        assessment("standards", 0, "confirmed", "relevant"),
        assessment("standards", 1, "refuted", "relevant"),
        withDuplicate(assessment("states", 0, "confirmed", "relevant"), {
          taskId: "standards",
          findingPosition: 0,
        }),
      ],
      "judge/a",
    );
    writeSessionFile(sessionsDir, "yield/session.jsonl", [
      pilotEntry(workedStart),
      pilotEntry(workedCompletion),
      pilotEntry(cleanStart),
      pilotEntry(cleanCompletion),
      feedbackEntry(feedback),
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.tasks.assessments).toMatchObject({
      reported: 3,
      confirmed: 2,
      refuted: 1,
      uncertain: 0,
      unverified: 0,
      missing: 0,
      coverage: { numerator: 3, denominator: 3, rate: 1 },
      decisiveCoverage: { numerator: 3, denominator: 3, rate: 1 },
      confirmationRate: { numerator: 2, denominator: 3, rate: 2 / 3 },
    });
    expect(report.tasks.usefulness).toEqual({
      hits: 1,
      reviews: 2,
      perReviewYield: { numerator: 1, denominator: 2, rate: 1 / 2 },
      excludedReviews: {
        missingCompletion: 0,
        incompleteResults: 0,
        unassessed: 0,
        partiallyAssessed: 0,
        unknownUsefulness: 0,
      },
    });
    const standards = report.tasks.comparisons.find(
      (group) => group.comparison.profile === "standards",
    );
    const states = report.tasks.comparisons.find((group) => group.comparison.profile === "states");
    expect(standards?.usefulness).toEqual({
      hits: 1,
      reviews: 2,
      perReviewYield: { numerator: 1, denominator: 2, rate: 1 / 2 },
    });
    expect(states?.usefulness).toEqual({
      hits: 1,
      reviews: 1,
      perReviewYield: { numerator: 1, denominator: 1, rate: 1 },
    });
  });

  it("excludes incomplete, missing and partially assessed Reviews from yield without changing confirmation", () => {
    const sessionsDir = tempDir("supi-review-usefulness-");
    const [hitStart, hitCompletion] = reviewRecords({
      executionId: "exec-yield-hit",
      startedAt: "2026-12-11T10:00:00.000Z",
      projectKey: "project-yield",
      tasks: [
        taskObservation({
          taskId: "hit",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const [resolvedStart, resolvedCompletion] = reviewRecords({
      executionId: "exec-yield-resolved",
      startedAt: "2026-12-11T10:10:00.000Z",
      projectKey: "project-yield",
      tasks: [
        taskObservation({
          taskId: "resolved",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const [unassessedStart, unassessedCompletion] = reviewRecords({
      executionId: "exec-yield-unassessed",
      startedAt: "2026-12-11T10:20:00.000Z",
      projectKey: "project-yield",
      tasks: [
        taskObservation({
          taskId: "unassessed",
          profile: "standards",
          findings: [{ impact: "low" }, { impact: "low" }],
        }),
      ],
    });
    const [partialStart, partialCompletion] = reviewRecords({
      executionId: "exec-yield-partial",
      startedAt: "2026-12-11T10:30:00.000Z",
      projectKey: "project-yield",
      tasks: [
        taskObservation({
          taskId: "partial",
          profile: "standards",
          findings: [{ impact: "low" }, { impact: "low" }],
        }),
      ],
    });
    const [incompleteStart, incompleteCompletion] = reviewRecords({
      executionId: "exec-yield-incomplete",
      startedAt: "2026-12-11T10:40:00.000Z",
      projectKey: "project-yield",
      tasks: [
        taskObservation({
          taskId: "incomplete",
          profile: "standards",
          criteriaCoverage: "incomplete",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const [missingStart] = reviewRecords({
      executionId: "exec-yield-missing-completion",
      startedAt: "2026-12-11T10:50:00.000Z",
      projectKey: "project-yield",
      tasks: [
        taskObservation({
          taskId: "missing",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const [legacyStart, legacyCompletion] = reviewRecords({
      executionId: "exec-yield-legacy",
      startedAt: "2026-12-11T11:00:00.000Z",
      projectKey: "project-yield",
      tasks: [
        {
          taskId: "legacy",
          mode: "change",
          profile: "standards",
          status: "completed",
          modelId: "test/model",
          requestedThinkingLevel: "max",
          effectiveThinkingLevel: "high",
          verdict: "pass",
          criteriaCoverage: "complete",
        },
      ],
    });
    writeSessionFile(sessionsDir, "yield/session.jsonl", [
      pilotEntry(hitStart),
      pilotEntry(hitCompletion),
      pilotEntry(resolvedStart),
      pilotEntry(resolvedCompletion),
      pilotEntry(unassessedStart),
      pilotEntry(unassessedCompletion),
      pilotEntry(partialStart),
      pilotEntry(partialCompletion),
      pilotEntry(incompleteStart),
      pilotEntry(incompleteCompletion),
      pilotEntry(missingStart),
      pilotEntry(legacyStart),
      pilotEntry(legacyCompletion),
      feedbackEntry(
        feedbackRecord("exec-yield-hit", "2026-12-11T10:01:00.000Z", [
          assessment("hit", 0, "confirmed", "relevant"),
        ]),
      ),
      feedbackEntry(
        feedbackRecord("exec-yield-resolved", "2026-12-11T10:11:00.000Z", [
          assessment("resolved", 0, "confirmed", "no-longer-applicable"),
        ]),
      ),
      feedbackEntry(
        feedbackRecord("exec-yield-partial", "2026-12-11T10:31:00.000Z", [
          assessment("partial", 0, "confirmed", "relevant"),
        ]),
      ),
      feedbackEntry(
        feedbackRecord("exec-yield-incomplete", "2026-12-11T10:41:00.000Z", [
          assessment("incomplete", 0, "confirmed", "relevant"),
        ]),
      ),
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.tasks.assessments).toEqual({
      reported: 7,
      confirmed: 4,
      refuted: 0,
      uncertain: 0,
      unverified: 0,
      missing: 3,
      coverage: { numerator: 4, denominator: 7, rate: 4 / 7 },
      decisiveCoverage: { numerator: 4, denominator: 7, rate: 4 / 7 },
      confirmationRate: { numerator: 4, denominator: 4, rate: 1 },
    });
    expect(report.tasks.usefulness).toEqual({
      hits: 1,
      reviews: 2,
      perReviewYield: { numerator: 1, denominator: 2, rate: 1 / 2 },
      excludedReviews: {
        missingCompletion: 1,
        incompleteResults: 2,
        unassessed: 1,
        partiallyAssessed: 1,
        unknownUsefulness: 0,
      },
    });
    expect(report.tasks.comparisons[0]?.usefulness).toEqual({
      hits: 1,
      reviews: 2,
      perReviewYield: { numerator: 1, denominator: 2, rate: 1 / 2 },
    });
  });

  it("treats unknown relevance and inconclusive assessments as unknown usefulness and applies corrections", () => {
    const sessionsDir = tempDir("supi-review-usefulness-");
    const [unknownStart, unknownCompletion] = reviewRecords({
      executionId: "exec-unknown-relevance",
      startedAt: "2026-12-12T10:00:00.000Z",
      projectKey: "project-unknown",
      tasks: [
        taskObservation({
          taskId: "unknown-rel",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const [unverifiedStart, unverifiedCompletion] = reviewRecords({
      executionId: "exec-unverified-yield",
      startedAt: "2026-12-12T10:10:00.000Z",
      projectKey: "project-unknown",
      tasks: [
        taskObservation({
          taskId: "unverified",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const [uncertainStart, uncertainCompletion] = reviewRecords({
      executionId: "exec-uncertain-yield",
      startedAt: "2026-12-12T10:20:00.000Z",
      projectKey: "project-unknown",
      tasks: [
        taskObservation({
          taskId: "uncertain",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const [correctedStart, correctedCompletion] = reviewRecords({
      executionId: "exec-corrected-yield",
      startedAt: "2026-12-12T10:30:00.000Z",
      projectKey: "project-unknown",
      tasks: [
        taskObservation({
          taskId: "corrected",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    writeSessionFile(sessionsDir, "yield/session.jsonl", [
      pilotEntry(unknownStart),
      pilotEntry(unknownCompletion),
      pilotEntry(unverifiedStart),
      pilotEntry(unverifiedCompletion),
      pilotEntry(uncertainStart),
      pilotEntry(uncertainCompletion),
      pilotEntry(correctedStart),
      pilotEntry(correctedCompletion),
      feedbackEntry(
        feedbackRecord("exec-unknown-relevance", "2026-12-12T10:01:00.000Z", [
          assessment("unknown-rel", 0, "confirmed", "unknown"),
        ]),
      ),
      feedbackEntry(
        feedbackRecord("exec-unverified-yield", "2026-12-12T10:11:00.000Z", [
          assessment("unverified", 0, "unverified", "unknown"),
        ]),
      ),
      feedbackEntry(
        feedbackRecord("exec-uncertain-yield", "2026-12-12T10:21:00.000Z", [
          assessment("uncertain", 0, "uncertain", "relevant"),
        ]),
      ),
      feedbackEntry(
        feedbackRecord("exec-corrected-yield", "2026-12-12T10:31:00.000Z", [
          assessment("corrected", 0, "confirmed", "relevant"),
        ]),
      ),
      feedbackEntry(
        feedbackRecord("exec-corrected-yield", "2026-12-12T10:32:00.000Z", [
          assessment("corrected", 0, "refuted", "unknown"),
        ]),
      ),
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.tasks.assessments).toEqual({
      reported: 4,
      confirmed: 1,
      refuted: 1,
      uncertain: 1,
      unverified: 1,
      missing: 0,
      coverage: { numerator: 4, denominator: 4, rate: 1 },
      decisiveCoverage: { numerator: 2, denominator: 4, rate: 1 / 2 },
      confirmationRate: { numerator: 1, denominator: 2, rate: 1 / 2 },
    });
    expect(report.tasks.usefulness).toEqual({
      hits: 0,
      reviews: 1,
      perReviewYield: { numerator: 0, denominator: 1, rate: 0 },
      excludedReviews: {
        missingCompletion: 0,
        incompleteResults: 0,
        unassessed: 0,
        partiallyAssessed: 0,
        unknownUsefulness: 3,
      },
    });
    expect(report.tasks.comparisons[0]?.usefulness).toEqual({
      hits: 0,
      reviews: 1,
      perReviewYield: { numerator: 0, denominator: 1, rate: 0 },
    });
  });

  it("applies a long linear correction chain without building competing prefix histories", () => {
    const sessionsDir = tempDir("supi-review-assessments-");
    const [start, completion] = reviewRecords({
      executionId: "exec-chain",
      startedAt: "2026-12-05T10:00:00.000Z",
      projectKey: "project-chain",
      tasks: [
        taskObservation({
          taskId: "gamma",
          profile: "standards",
          findings: [{ impact: "low" }],
        }),
      ],
    });
    const count = 400;
    const base = Date.parse("2026-12-05T10:01:00.000Z");
    const records = Array.from({ length: count }, (_, index) =>
      feedbackEntry(
        feedbackRecord(
          "exec-chain",
          new Date(base + (count - index) * 1_000).toISOString(),
          [assessment("gamma", 0, index === count - 1 ? "refuted" : "confirmed", "relevant")],
          `judge/${index}`,
        ),
      ),
    );
    writeSessionFile(sessionsDir, "chain/session.jsonl", [
      pilotEntry(start),
      pilotEntry(completion),
      ...records,
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.coverage.divergentFeedbackHistories).toBe(0);
    expect(report.tasks.assessments).toMatchObject({
      reported: 1,
      confirmed: 0,
      refuted: 1,
      missing: 0,
    });
  });
});
