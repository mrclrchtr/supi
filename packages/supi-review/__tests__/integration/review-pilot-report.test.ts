import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { repositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { describe, expect, it, vi } from "vitest";
import {
  completedRunResult,
  feedbackEntry,
  findingAssessment,
  pilotEntry,
  reviewerModel,
  reviewerStartup,
  reviewFeedbackRecord,
  savedReviewRecords,
  temporaryDirectories,
  writeSessionEntries as writeSessionFile,
  zeroAssessmentMetrics as zeroAssessments,
  zeroExcludedReviews,
  zeroUsefulnessMetrics as zeroUsefulness,
} from "../helpers/review-pilot.ts";
import { testReviewers } from "../helpers/reviewers.ts";

const mocks = vi.hoisted(() => ({ runReviewer: vi.fn() }));
vi.mock("../../src/tool/review_run/runner.ts", () => ({ runReviewer: mocks.runReviewer }));

import { REVIEW_FEEDBACK_ENTRY_TYPE } from "../../src/feedback/records.ts";
import {
  REVIEW_PILOT_ENTRY_TYPE,
  type ReviewPilotCompletionRecord,
  type ReviewPilotStartRecord,
  type ReviewPilotTaskObservation,
} from "../../src/pilot/records.ts";
import { readReviewPilotEntries, readReviewPilotReport } from "../../src/pilot/report.ts";
import { createPiSessionBoundary } from "../../src/session-boundary.ts";
import { runReview } from "../../src/tool/review_run/workflow.ts";

vi.setConfig({ testTimeout: 20_000 });

const initializeRepository = repositoryTemplate();

let nextEntryId = 0;

function rawPilotEntry(data: unknown): unknown {
  return {
    type: "custom",
    id: `pilot-${++nextEntryId}`,
    parentId: null,
    timestamp: "2026-12-01T00:00:00.000Z",
    customType: REVIEW_PILOT_ENTRY_TYPE,
    data,
  };
}

function reviewRecords(
  executionId: string,
  startedAt: string,
  durationMs = 4_000,
): [ReviewPilotStartRecord, ReviewPilotCompletionRecord] {
  return savedReviewRecords({
    executionId,
    projectKey: "project-window",
    startedAt,
    durationMs,
    reviewer: {
      modelId: "test/model",
      requestedThinkingLevel: "medium",
      effectiveThinkingLevel: "medium",
    },
    tasks: [
      taskObservation({
        taskId: "state",
        mode: "state",
        profile: null,
        status: "completed",
        durationMs: 3_000,
        modelId: "test/model",
        requestedThinkingLevel: "medium",
        effectiveThinkingLevel: "medium",
        verdict: "pass",
        criteriaCoverage: "complete",
      }),
    ],
  });
}

function taskObservation(observation: ReviewPilotTaskObservation): ReviewPilotTaskObservation {
  return observation;
}

describe("Review pilot baseline report", () => {
  const tempDir = temporaryDirectories();

  it("reports zero denominators and ignores legacy sessions without pilot records", () => {
    const sessionsDir = tempDir("supi-review-report-");
    writeSessionFile(sessionsDir, "legacy/session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "legacy",
        timestamp: "2026-11-20T10:00:00.000Z",
        cwd: "/home/alice/secret-repo",
      },
      {
        type: "message",
        id: "m1",
        parentId: null,
        timestamp: "2026-11-20T10:00:01.000Z",
        message: { role: "user", content: "SECRET INSTRUCTION", timestamp: 1 },
      },
      {
        type: "custom",
        id: "c1",
        parentId: "m1",
        timestamp: "2026-11-20T10:00:02.000Z",
        customType: "other-extension",
        data: { text: "SECRET FINDING TITLE" },
      },
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report).toMatchObject({
      scope: { since: null, until: null },
      sessions: { scanned: 1, withRecords: 0 },
      coverage: {
        records: 0,
        invalidRecords: 0,
        duplicatesSkipped: 0,
        outsideWindow: 0,
        completionsWithoutStart: 0,
        divergentFeedbackHistories: 0,
      },
      reviews: {
        starts: 0,
        completions: 0,
        missingCompletions: 0,
        status: { completed: 0, failed: 0, canceled: 0 },
        failureRate: { numerator: 0, denominator: 0, rate: null },
        runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
      },
      recovery: {
        tasks: 0,
        attempted: 0,
        incidence: { numerator: 0, denominator: 0, rate: null },
        outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
        runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
        byStartingModel: [],
      },
      tasks: {
        total: 0,
        status: { completed: 0, failed: 0, canceled: 0, timeout: 0 },
        outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
        failureRate: { numerator: 0, denominator: 0, rate: null },
        runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
        assessments: zeroAssessments,
        usefulness: { ...zeroUsefulness, excludedReviews: zeroExcludedReviews },
        context: {
          requestedThinkingLevels: {},
          projects: {},
          deliveries: {},
          changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
          assessingModels: {},
        },
        comparisons: [],
      },
      limits: expect.any(Array),
    });
    expect(report.limits.join(" ")).toMatch(/recall/i);
    expect(report.limits.join(" ")).toMatch(/accuracy/i);
    const comparison = report.limits.find((limit) => /controlled comparison/i.test(limit));
    expect(comparison).toMatch(/user instructions/i);
    expect(comparison).toMatch(/provider permissions/i);
    expect(comparison).toMatch(/model availability/i);
    expect(comparison).toMatch(/web/i);
    expect(comparison).toMatch(/codemode/i);
    expect(comparison).toMatch(/recovery/i);
    expect(report.limits.join(" ")).toMatch(/divergent feedback histories/i);
    expect(JSON.stringify(report)).not.toContain("SECRET");
  });

  it("retains only branch topology and relevant pilot or feedback data from saved sessions", () => {
    const sessionsDir = tempDir("supi-review-retain-");
    const [start] = reviewRecords("exec-retain", "2026-12-01T10:00:00.000Z");
    const feedback = reviewFeedbackRecord("exec-retain", "2026-12-01T10:01:00.000Z", [
      findingAssessment("state", 0, "confirmed", "relevant"),
    ]);
    const file = writeSessionFile(sessionsDir, "retain/session.jsonl", [
      {
        type: "message",
        id: "m1",
        parentId: null,
        timestamp: "2026-12-01T09:59:00.000Z",
        message: {
          role: "user",
          content: "SECRET INSTRUCTION",
          attachments: [{ type: "file", data: "SECRET ATTACHMENT" }],
        },
      },
      { ...(pilotEntry(start) as Record<string, unknown>), id: "pilot-start", parentId: "m1" },
      {
        ...(feedbackEntry(feedback) as Record<string, unknown>),
        id: "feedback-1",
        parentId: "pilot-start",
      },
      {
        type: "message",
        id: "unrelated",
        parentId: "m1",
        timestamp: "2026-12-01T10:02:00.000Z",
        message: { role: "assistant", content: "SECRET UNRELATED" },
      },
    ]);

    const retained = readReviewPilotEntries(file);
    const serialized = JSON.stringify(retained);
    expect(serialized).not.toContain("SECRET");
    expect(serialized).not.toContain("attachments");
    expect(serialized).not.toContain("unrelated");
    expect(retained).toHaveLength(3);
    expect(retained[0]).toEqual({ id: "m1", parentId: null });
    expect(retained[1]).toMatchObject({
      id: "pilot-start",
      parentId: "m1",
      type: "custom",
      customType: REVIEW_PILOT_ENTRY_TYPE,
      data: start,
    });
    expect(retained[2]).toMatchObject({
      id: "feedback-1",
      parentId: "pilot-start",
      type: "custom",
      customType: REVIEW_FEEDBACK_ENTRY_TYPE,
      data: feedback,
    });
  });

  it("retains no topology from a legacy session without pilot or feedback records", () => {
    const sessionsDir = tempDir("supi-review-retain-legacy-");
    const file = writeSessionFile(sessionsDir, "legacy/session.jsonl", [
      { type: "session", version: 3, id: "legacy", timestamp: "2026-11-20T10:00:00.000Z" },
      {
        type: "message",
        id: "m1",
        parentId: null,
        timestamp: "2026-11-20T10:00:01.000Z",
        message: { role: "user", content: "Legacy history.", timestamp: 1 },
      },
      {
        type: "custom",
        id: "c1",
        parentId: "m1",
        timestamp: "2026-11-20T10:00:02.000Z",
        customType: "other-extension",
        data: { text: "Unrelated custom entry." },
      },
    ]);

    expect(readReviewPilotEntries(file)).toEqual([]);
  });

  it("reports a saved-session example with independently calculated metrics and comparison groups", () => {
    const sessionsDir = tempDir("supi-review-report-");
    const alphaStart: ReviewPilotStartRecord = {
      version: 1,
      kind: "review-start",
      executionId: "exec-alpha",
      startedAt: "2026-12-01T10:00:00.000Z",
      delivery: "foreground",
      projectKey: "project-alpha",
      reviewer: { modelId: "test/alpha", requestedThinkingLevel: "max" },
      tasks: [
        { taskId: "standards", mode: "change", profile: "standards" },
        { taskId: "criteria", mode: "change", profile: "standards" },
        { taskId: "state-custom", mode: "state", profile: null },
      ],
    };
    const alphaCompletion: ReviewPilotCompletionRecord = {
      version: 1,
      kind: "review-completion",
      executionId: "exec-alpha",
      startedAt: "2026-12-01T10:00:00.000Z",
      settledAt: "2026-12-01T10:00:30.000Z",
      durationMs: 30_000,
      delivery: "foreground",
      projectKey: "project-alpha",
      changeSize: { files: 2, additions: 5, deletions: 1 },
      status: "completed",
      reviewer: {
        modelId: "test/alpha",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "high",
      },
      tasks: [
        taskObservation({
          taskId: "standards",
          mode: "change",
          profile: "standards",
          status: "completed",
          durationMs: 12_000,
          modelId: "test/alpha",
          requestedThinkingLevel: "max",
          effectiveThinkingLevel: "high",
          verdict: "issues",
          criteriaCoverage: "complete",
        }),
        taskObservation({
          taskId: "criteria",
          mode: "change",
          profile: "standards",
          status: "completed",
          durationMs: 20_000,
          modelId: "test/alpha",
          requestedThinkingLevel: "max",
          effectiveThinkingLevel: "high",
          verdict: "incomplete",
          criteriaCoverage: "incomplete",
        }),
        taskObservation({
          taskId: "state-custom",
          mode: "state",
          profile: null,
          status: "completed",
          durationMs: 18_000,
          modelId: "test/alpha",
          requestedThinkingLevel: "max",
          effectiveThinkingLevel: "high",
          verdict: "pass",
          criteriaCoverage: "complete",
        }),
      ],
    };
    const betaStart: ReviewPilotStartRecord = {
      version: 1,
      kind: "review-start",
      executionId: "exec-beta",
      startedAt: "2026-12-01T11:00:00.000Z",
      delivery: "foreground",
      projectKey: "project-beta",
      reviewer: { modelId: "test/beta", requestedThinkingLevel: "high" },
      tasks: [{ taskId: "standards", mode: "change", profile: "standards" }],
    };
    const betaCompletion: ReviewPilotCompletionRecord = {
      version: 1,
      kind: "review-completion",
      executionId: "exec-beta",
      startedAt: "2026-12-01T11:00:00.000Z",
      settledAt: "2026-12-01T11:00:00.500Z",
      durationMs: 500,
      delivery: "foreground",
      projectKey: "project-beta",
      status: "failed",
      reviewer: { modelId: "test/beta", requestedThinkingLevel: "high" },
      tasks: [],
    };
    const gammaStart: ReviewPilotStartRecord = {
      version: 1,
      kind: "review-start",
      executionId: "exec-gamma",
      startedAt: "2026-12-02T09:00:00.000Z",
      delivery: "background",
      projectKey: "project-alpha",
      reviewer: { modelId: "test/gamma", requestedThinkingLevel: "high" },
      tasks: [
        { taskId: "standards-1", mode: "change", profile: "standards" },
        { taskId: "standards-2", mode: "change", profile: "standards" },
        { taskId: "standards-3", mode: "change", profile: "standards" },
        { taskId: "state-1", mode: "state", profile: null },
        { taskId: "state-2", mode: "state", profile: null },
      ],
    };
    const gammaCompletion: ReviewPilotCompletionRecord = {
      version: 1,
      kind: "review-completion",
      executionId: "exec-gamma",
      startedAt: "2026-12-02T09:00:00.000Z",
      settledAt: "2026-12-02T09:01:00.000Z",
      durationMs: 60_000,
      delivery: "background",
      projectKey: "project-alpha",
      changeSize: { files: 10, additions: 20, deletions: 0 },
      status: "completed",
      reviewer: {
        modelId: "test/gamma",
        requestedThinkingLevel: "high",
        effectiveThinkingLevel: "medium",
      },
      tasks: [
        taskObservation({
          taskId: "standards-1",
          mode: "change",
          profile: "standards",
          status: "completed",
          durationMs: 10_000,
          modelId: "test/gamma",
          requestedThinkingLevel: "high",
          effectiveThinkingLevel: "medium",
          verdict: "pass",
          criteriaCoverage: "complete",
        }),
        taskObservation({
          taskId: "standards-2",
          mode: "change",
          profile: "standards",
          status: "failed",
          durationMs: 20_000,
          modelId: "test/gamma",
          requestedThinkingLevel: "high",
          effectiveThinkingLevel: "medium",
          failureCode: "missing-structured-output",
        }),
        taskObservation({
          taskId: "standards-3",
          mode: "change",
          profile: "standards",
          status: "timeout",
          durationMs: 55_000,
          modelId: "test/gamma",
          requestedThinkingLevel: "high",
          effectiveThinkingLevel: "medium",
        }),
        taskObservation({
          taskId: "state-1",
          mode: "state",
          profile: null,
          status: "completed",
          modelId: "test/gamma",
          requestedThinkingLevel: "high",
          effectiveThinkingLevel: "medium",
          verdict: "pass",
          criteriaCoverage: "complete",
        }),
        taskObservation({
          taskId: "state-2",
          mode: "state",
          profile: null,
          status: "canceled",
          durationMs: 5_000,
          modelId: "test/gamma",
          requestedThinkingLevel: "high",
          effectiveThinkingLevel: "medium",
        }),
      ],
    };
    const deltaStart: ReviewPilotStartRecord = {
      version: 1,
      kind: "review-start",
      executionId: "exec-delta",
      startedAt: "2026-12-02T12:00:00.000Z",
      delivery: "foreground",
      projectKey: "project-beta",
      reviewer: { modelId: "test/alpha", requestedThinkingLevel: "max" },
      tasks: [{ taskId: "pending", mode: "change", profile: "standards" }],
    };

    const secretMessage = {
      type: "message",
      id: "secret-message",
      parentId: null,
      timestamp: "2026-12-01T09:59:00.000Z",
      message: {
        role: "user",
        content: "SECRET INSTRUCTION /home/alice/secret-repo/src/private.ts",
        timestamp: 1,
      },
    };
    writeSessionFile(sessionsDir, "alpha/session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "session-alpha",
        timestamp: "2026-12-01T09:59:00.000Z",
        cwd: "/home/alice/secret-repo",
      },
      secretMessage,
      pilotEntry(alphaStart),
      pilotEntry(alphaCompletion),
      pilotEntry(deltaStart),
    ]);
    writeSessionFile(sessionsDir, "beta/session.jsonl", [
      pilotEntry(betaStart),
      pilotEntry(betaCompletion),
    ]);
    writeSessionFile(sessionsDir, "gamma/session.jsonl", [
      pilotEntry(gammaStart),
      pilotEntry(gammaCompletion),
    ]);

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.sessions).toEqual({ scanned: 3, withRecords: 3 });
    expect(report.coverage).toEqual({
      records: 7,
      invalidRecords: 0,
      duplicatesSkipped: 0,
      outsideWindow: 0,
      completionsWithoutStart: 0,
      divergentFeedbackHistories: 0,
    });
    expect(report.reviews).toEqual({
      excludedUsageTasksWithoutCompletion: 0,
      starts: 4,
      completions: 3,
      missingCompletions: 1,
      status: { completed: 2, failed: 1, canceled: 0 },
      failureRate: { numerator: 1, denominator: 3, rate: 1 / 3 },
      runtimeMs: { samples: 3, medianMs: 30_000, p90Ms: 60_000 },
    });
    expect(report.recovery).toEqual({
      tasks: 8,
      attempted: 0,
      incidence: { numerator: 0, denominator: 8, rate: 0 },
      outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
      byStartingModel: [
        {
          modelId: "test/alpha",
          tasks: 3,
          attempted: 0,
          incidence: { numerator: 0, denominator: 3, rate: 0 },
          outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
          attempts: [],
        },
        {
          modelId: "test/gamma",
          tasks: 5,
          attempted: 0,
          incidence: { numerator: 0, denominator: 5, rate: 0 },
          outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
          attempts: [],
        },
      ],
    });
    expect(report.tasks).toMatchObject({
      total: 8,
      status: { completed: 5, failed: 1, canceled: 1, timeout: 1 },
      outcomes: {
        clean: 3,
        findings: 1,
        incomplete: 1,
        failed: 1,
        canceled: 1,
        timeout: 1,
      },
      failureRate: { numerator: 1, denominator: 8, rate: 0.125 },
      runtimeMs: { samples: 7, medianMs: 18_000, p90Ms: 55_000 },
      assessments: zeroAssessments,
      usefulness: {
        ...zeroUsefulness,
        excludedReviews: {
          ...zeroExcludedReviews,
          missingCompletion: 1,
          incompleteResults: 3,
        },
      },
      context: {
        requestedThinkingLevels: { high: 5, max: 3 },
        projects: { "project-alpha": 2 },
        deliveries: { background: 1, foreground: 1 },
        changeSizes: { reviews: 2, files: 12, additions: 25, deletions: 1 },
        assessingModels: {},
      },
      comparisons: expect.arrayContaining([
        {
          comparison: {
            modelId: "test/alpha",
            effectiveThinkingLevel: "high",
            profile: "standards",
            mode: "change",
            recovery: "none",
          },
          total: 2,
          status: { completed: 2, failed: 0, canceled: 0, timeout: 0 },
          outcomes: { clean: 0, findings: 1, incomplete: 1, failed: 0, canceled: 0, timeout: 0 },
          failureRate: { numerator: 0, denominator: 2, rate: 0 },
          runtimeMs: { samples: 2, medianMs: 16_000, p90Ms: 20_000 },
          assessments: zeroAssessments,
          usefulness: zeroUsefulness,
          usage: expect.objectContaining({ cost: { total: null, observed: 0, missing: 2 } }),
          context: {
            requestedThinkingLevels: { max: 2 },
            projects: { "project-alpha": 1 },
            deliveries: { foreground: 1 },
            changeSizes: { reviews: 1, files: 2, additions: 5, deletions: 1 },
            assessingModels: {},
          },
        },
        {
          comparison: {
            modelId: "test/alpha",
            effectiveThinkingLevel: "high",
            profile: null,
            mode: "state",
            recovery: "none",
          },
          total: 1,
          status: { completed: 1, failed: 0, canceled: 0, timeout: 0 },
          outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          failureRate: { numerator: 0, denominator: 1, rate: 0 },
          runtimeMs: { samples: 1, medianMs: 18_000, p90Ms: 18_000 },
          assessments: zeroAssessments,
          usefulness: zeroUsefulness,
          usage: expect.objectContaining({ cost: { total: null, observed: 0, missing: 1 } }),
          context: {
            requestedThinkingLevels: { max: 1 },
            projects: { "project-alpha": 1 },
            deliveries: { foreground: 1 },
            changeSizes: { reviews: 1, files: 2, additions: 5, deletions: 1 },
            assessingModels: {},
          },
        },
        {
          comparison: {
            modelId: "test/gamma",
            effectiveThinkingLevel: "medium",
            profile: "standards",
            mode: "change",
            recovery: "none",
          },
          total: 3,
          status: { completed: 1, failed: 1, canceled: 0, timeout: 1 },
          outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 1, canceled: 0, timeout: 1 },
          failureRate: { numerator: 1, denominator: 3, rate: 1 / 3 },
          runtimeMs: { samples: 3, medianMs: 20_000, p90Ms: 55_000 },
          assessments: zeroAssessments,
          usefulness: zeroUsefulness,
          usage: expect.objectContaining({ cost: { total: null, observed: 0, missing: 3 } }),
          context: {
            requestedThinkingLevels: { high: 3 },
            projects: { "project-alpha": 1 },
            deliveries: { background: 1 },
            changeSizes: { reviews: 1, files: 10, additions: 20, deletions: 0 },
            assessingModels: {},
          },
        },
        {
          comparison: {
            modelId: "test/gamma",
            effectiveThinkingLevel: "medium",
            profile: null,
            mode: "state",
            recovery: "none",
          },
          total: 2,
          status: { completed: 1, failed: 0, canceled: 1, timeout: 0 },
          outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 1, timeout: 0 },
          failureRate: { numerator: 0, denominator: 2, rate: 0 },
          runtimeMs: { samples: 1, medianMs: 5_000, p90Ms: 5_000 },
          assessments: zeroAssessments,
          usefulness: zeroUsefulness,
          usage: expect.objectContaining({ cost: { total: null, observed: 0, missing: 2 } }),
          context: {
            requestedThinkingLevels: { high: 2 },
            projects: { "project-alpha": 1 },
            deliveries: { background: 1 },
            changeSizes: { reviews: 1, files: 10, additions: 20, deletions: 0 },
            assessingModels: {},
          },
        },
      ]),
    });
    expect(report.tasks.comparisons).toHaveLength(4);
    expect(JSON.stringify(report)).not.toContain("SECRET");
    expect(JSON.stringify(report)).not.toContain("/home/alice");
    expect(JSON.stringify(report)).not.toContain("exec-");
  });

  it("applies the time window by start time, keeps restored files and deduplicates history", () => {
    const sessionsDir = tempDir("supi-review-report-");
    const [oneStart, oneCompletion] = reviewRecords("exec-one", "2026-12-02T10:00:00.000Z");
    writeSessionFile(sessionsDir, "a/session.jsonl", [
      pilotEntry(oneStart),
      pilotEntry(oneCompletion),
    ]);
    writeSessionFile(sessionsDir, "z/session-copy.jsonl", [
      pilotEntry(oneStart),
      pilotEntry(oneCompletion),
    ]);
    const [pastStart, pastCompletion] = reviewRecords("exec-past", "2026-11-15T10:00:00.000Z");
    writeSessionFile(sessionsDir, "old/session.jsonl", [
      pilotEntry(pastStart),
      pilotEntry(pastCompletion),
    ]);
    const [futureStart, futureCompletion] = reviewRecords(
      "exec-future",
      "2026-12-04T10:00:00.000Z",
    );
    writeSessionFile(sessionsDir, "future/session.jsonl", [
      pilotEntry(futureStart),
      pilotEntry(futureCompletion),
    ]);
    writeSessionFile(sessionsDir, "bad/session.jsonl", [
      rawPilotEntry({
        version: 2,
        kind: "review-start",
        executionId: "exec-legacy",
        startedAt: "2026-12-02T10:00:00.000Z",
      }),
      rawPilotEntry({
        version: 1,
        kind: "review-completion",
        executionId: "exec-broken",
        startedAt: "2026-12-02T10:00:00.000Z",
        status: "completed",
      }),
    ]);
    writeSessionFile(sessionsDir, "legacy/session.jsonl", [
      {
        type: "message",
        id: "m1",
        parentId: null,
        timestamp: "2026-12-02T09:00:00.000Z",
        message: { role: "user", content: "Legacy history without pilot records.", timestamp: 1 },
      },
    ]);
    const [restoredStart, restoredCompletion] = reviewRecords(
      "exec-restored",
      "2026-12-02T11:00:00.000Z",
      9_000,
    );
    const restoredFile = writeSessionFile(sessionsDir, "restored/session.jsonl", [
      pilotEntry(restoredStart),
      pilotEntry(restoredCompletion),
    ]);
    // A restored session file keeps an old modification time; the window selects by startedAt.
    const oldMtime = new Date("2026-11-01T00:00:00.000Z");
    utimesSync(restoredFile, oldMtime, oldMtime);
    const orphanCompletion: ReviewPilotCompletionRecord = {
      version: 1,
      kind: "review-completion",
      executionId: "exec-orphan",
      startedAt: "2026-12-02T13:00:00.000Z",
      settledAt: "2026-12-02T13:00:02.000Z",
      durationMs: 2_000,
      delivery: "foreground",
      projectKey: "project-window",
      status: "canceled",
      reviewer: { modelId: "test/model", requestedThinkingLevel: "medium" },
      tasks: [],
    };
    writeSessionFile(sessionsDir, "orphan/session.jsonl", [pilotEntry(orphanCompletion)]);

    const report = readReviewPilotReport({
      sessionsDir,
      since: Date.parse("2026-12-01T00:00:00.000Z"),
      until: Date.parse("2026-12-03T00:00:00.000Z"),
    });

    expect(report.scope).toEqual({
      since: "2026-12-01T00:00:00.000Z",
      until: "2026-12-03T00:00:00.000Z",
    });
    expect(report.sessions).toEqual({ scanned: 8, withRecords: 3 });
    expect(report.coverage).toEqual({
      records: 13,
      invalidRecords: 2,
      duplicatesSkipped: 2,
      outsideWindow: 4,
      completionsWithoutStart: 1,
      divergentFeedbackHistories: 0,
    });
    expect(report.reviews).toEqual({
      excludedUsageTasksWithoutCompletion: 0,
      starts: 2,
      completions: 3,
      missingCompletions: 0,
      status: { completed: 2, failed: 0, canceled: 1 },
      failureRate: { numerator: 0, denominator: 3, rate: 0 },
      runtimeMs: { samples: 3, medianMs: 4_000, p90Ms: 9_000 },
    });
    expect(report.recovery).toEqual({
      tasks: 2,
      attempted: 0,
      incidence: { numerator: 0, denominator: 2, rate: 0 },
      outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
      byStartingModel: [
        {
          modelId: "test/model",
          tasks: 2,
          attempted: 0,
          incidence: { numerator: 0, denominator: 2, rate: 0 },
          outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
          attempts: [],
        },
      ],
    });
    expect(report.tasks).toMatchObject({
      total: 2,
      status: { completed: 2, failed: 0, canceled: 0, timeout: 0 },
      outcomes: { clean: 2, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      failureRate: { numerator: 0, denominator: 2, rate: 0 },
      runtimeMs: { samples: 2, medianMs: 3_000, p90Ms: 3_000 },
      assessments: zeroAssessments,
      usefulness: {
        ...zeroUsefulness,
        excludedReviews: { ...zeroExcludedReviews, incompleteResults: 3 },
      },
      context: {
        requestedThinkingLevels: { medium: 2 },
        projects: { "project-window": 2 },
        deliveries: { foreground: 2 },
        changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
        assessingModels: {},
      },
      comparisons: [
        {
          comparison: {
            modelId: "test/model",
            effectiveThinkingLevel: "medium",
            profile: null,
            mode: "state",
            recovery: "none",
          },
          total: 2,
          status: { completed: 2, failed: 0, canceled: 0, timeout: 0 },
          outcomes: { clean: 2, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          failureRate: { numerator: 0, denominator: 2, rate: 0 },
          runtimeMs: { samples: 2, medianMs: 3_000, p90Ms: 3_000 },
          assessments: zeroAssessments,
          usefulness: zeroUsefulness,
          context: {
            requestedThinkingLevels: { medium: 2 },
            projects: { "project-window": 2 },
            deliveries: { foreground: 2 },
            changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
            assessingModels: {},
          },
        },
      ],
    });
    expect(JSON.stringify(report)).not.toContain("exec-");
    expect(JSON.stringify(report)).not.toContain("Legacy history");
  });

  it("rejects malformed persisted pilot observations instead of trusting incomplete data", () => {
    const sessionsDir = tempDir("supi-review-report-");
    const completion = (executionId: string, tasks: unknown[]) => ({
      version: 1,
      kind: "review-completion",
      executionId,
      startedAt: "2026-12-02T10:00:00.000Z",
      settledAt: "2026-12-02T10:00:04.000Z",
      durationMs: 4_000,
      delivery: "foreground",
      projectKey: "project-validation",
      status: "completed",
      reviewer: {
        modelId: "test/model",
        requestedThinkingLevel: "medium",
        effectiveThinkingLevel: "medium",
      },
      tasks,
    });
    const completedTask = (overrides: Record<string, unknown>) => ({
      taskId: "state",
      mode: "state",
      profile: null,
      status: "completed",
      modelId: "test/model",
      requestedThinkingLevel: "medium",
      effectiveThinkingLevel: "medium",
      verdict: "pass",
      criteriaCoverage: "complete",
      findingCounts: {
        total: 0,
        blocking: 0,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 0 },
      },
      findings: [],
      ...overrides,
    });
    const failedTask = (overrides: Record<string, unknown>) => ({
      taskId: "state",
      mode: "state",
      profile: null,
      status: "failed",
      modelId: "test/model",
      requestedThinkingLevel: "medium",
      effectiveThinkingLevel: "medium",
      failureCode: "missing-structured-output",
      ...overrides,
    });
    const malformedRecords = [
      completion("exec-incomplete-counts", [
        completedTask({
          findingCounts: {
            total: 1,
            blocking: 1,
            nonBlocking: 0,
            byImpact: { low: 1, high: 0 },
          },
        }),
      ]),
      completion("exec-malformed-finding", [
        completedTask({
          verdict: "issues",
          findingCounts: {
            total: 1,
            blocking: 1,
            nonBlocking: 0,
            byImpact: { low: 0, medium: 1, high: 0 },
          },
          findings: [
            {
              position: 1,
              blocksAcceptance: true,
              impact: "medium",
              effort: "small",
              confidence: 2,
            },
          ],
        }),
      ]),
      completion("exec-bad-failure-code", [failedTask({ failureCode: "not-a-failure-code" })]),
      completion("exec-malformed-recovery", [
        failedTask({
          recovery: {
            status: "exhausted",
            attempts: [{ kind: "submission-recovery", modelId: "test/model", outcome: "mystery" }],
          },
        }),
      ]),
      completion("exec-fabricated-failed-terminal", [
        failedTask({ verdict: "pass", criteriaCoverage: "complete" }),
      ]),
    ];
    writeSessionFile(sessionsDir, "bad/session.jsonl", malformedRecords.map(rawPilotEntry));

    const report = readReviewPilotReport({ sessionsDir });

    expect(report.coverage.records).toBe(5);
    expect(report.coverage.invalidRecords).toBe(5);
    expect(report.sessions).toEqual({ scanned: 1, withRecords: 0 });
    expect(report.reviews).toMatchObject({ starts: 0, completions: 0, missingCompletions: 0 });
  });

  it("retains mixed completions without counting verification as a full verdict or yield", async () => {
    const cwd = tempDir("supi-review-report-repo-");
    initializeRepository(cwd);
    const sessionsDir = tempDir("supi-review-report-sessions-");
    const manager = SessionManager.create(cwd, sessionsDir);
    manager.appendMessage({ role: "user", content: "Review", timestamp: 1 });
    const session = createPiSessionBoundary(
      { appendEntry: (customType, data) => manager.appendCustomEntry(customType, data) },
      () => ({ sessionManager: manager }),
    );
    mocks.runReviewer.mockImplementation(async ({ task: { id } }: { task: { id: string } }) => {
      const completed = completedRunResult(id);
      if (id === "full") return completed;
      return {
        ...completed,
        value: {
          ...completed.value,
          assessment: "verification",
          outcome: "verified",
          coverage: { status: "complete", checked: "PRIVATE", excluded: "PRIVATE" },
          findingCounts: {
            total: 0,
            blocking: 0,
            nonBlocking: 0,
            byImpact: { low: 0, medium: 0, high: 0 },
          },
          reconciliation: [],
          accepted: [],
          reopened: [],
          obligations: [],
        },
      };
    });
    writeFileSync(join(cwd, "fix.ts"), "export const fixed = true;\n");
    await runReview({
      cwd,
      target: {},
      review: {
        tasks: [
          { id: "full", mode: "state", instructions: "Review state." },
          { id: "partial", mode: "change", instructions: "Verify fixes." },
        ],
      },
      reviewers: testReviewers(reviewerModel),
      pilot: { session },
    });
    const report = readReviewPilotReport({ sessionsDir });
    expect(report.coverage.invalidRecords).toBe(0);
    expect(report.tasks).toMatchObject({
      total: 2,
      status: { completed: 2 },
      outcomes: { clean: 1, findings: 0, incomplete: 0, verification: { verified: 1 } },
      usefulness: { reviews: 0 },
    });
    expect(JSON.stringify(manager.getBranch())).not.toContain("PRIVATE");
  });

  it("feeds a real foreground Review saved session into the report without changing the history", async () => {
    const cwd = tempDir("supi-review-report-repo-");
    initializeRepository(cwd);
    writeFileSync(join(cwd, "tracked.txt"), "frozen\n");
    mocks.runReviewer.mockReset();
    const sessionsDir = tempDir("supi-review-report-sessions-");
    const manager = SessionManager.create(cwd, sessionsDir);
    manager.appendMessage({ role: "user", content: "Start SECRET INSTRUCTION", timestamp: 1 });
    const session = createPiSessionBoundary(
      { appendEntry: (customType, data) => manager.appendCustomEntry(customType, data) },
      () => ({ sessionManager: manager }),
    );
    const base = Date.parse("2026-12-15T10:00:00.000Z");
    let clock = base;
    const pending = new Map<string, (result: unknown) => void>();
    mocks.runReviewer.mockImplementation(
      (invocation: { task: { id: string } }) =>
        new Promise((resolve) => {
          pending.set(invocation.task.id, resolve);
        }),
    );
    const outcomePromise = runReview({
      cwd,
      target: {},
      review: {
        tasks: [
          { id: "change", mode: "change", profile: "standards" },
          {
            id: "state",
            mode: "state",
            instructions: "Review SECRET INSTRUCTION /home/alice/private",
          },
        ],
      },
      reviewers: testReviewers(reviewerModel, "max"),
      pilot: { session, now: () => clock },
    });
    await vi.waitFor(() => expect(pending.size).toBe(2), reviewerStartup);
    clock = base + 12_000;
    pending.get("change")?.(
      completedRunResult("change", {
        summary: "SECRET FINDING TITLE",
        findings: [
          {
            title: "SECRET FINDING TITLE",
            description: "tracked.txt should not say frozen.",
            blocksAcceptance: true,
            impact: "high",
            effort: "medium",
            confidence: 0.8,
            location: { path: "tracked.txt", startLine: 1, endLine: 1 },
          },
        ],
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    clock = base + 18_000;
    pending.get("state")?.(completedRunResult("state", { summary: "Clean." }));
    const outcome = await outcomePromise;
    if (outcome.kind !== "completed") throw new Error(outcome.reason);
    const sessionFile = manager.getSessionFile();
    if (!sessionFile) throw new Error("Expected a saved session file.");
    const before = readFileSync(sessionFile, "utf8");
    expect(before).toContain(cwd);
    expect(before).toContain("SECRET INSTRUCTION");

    const options = { sessionsDir, since: base - 1_000, until: base + 60_000 };
    const report = readReviewPilotReport(options);

    expect(report.scope).toEqual({
      since: new Date(base - 1_000).toISOString(),
      until: new Date(base + 60_000).toISOString(),
    });
    expect(report.sessions).toEqual({ scanned: 1, withRecords: 1 });
    expect(report.coverage).toEqual({
      records: 2,
      invalidRecords: 0,
      duplicatesSkipped: 0,
      outsideWindow: 0,
      completionsWithoutStart: 0,
      divergentFeedbackHistories: 0,
    });
    expect(report.reviews).toEqual({
      excludedUsageTasksWithoutCompletion: 0,
      starts: 1,
      completions: 1,
      missingCompletions: 0,
      status: { completed: 1, failed: 0, canceled: 0 },
      failureRate: { numerator: 0, denominator: 1, rate: 0 },
      runtimeMs: { samples: 1, medianMs: 18_000, p90Ms: 18_000 },
    });
    expect(report.tasks).toMatchObject({
      total: 2,
      status: { completed: 2, failed: 0, canceled: 0, timeout: 0 },
      outcomes: { clean: 1, findings: 1, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      failureRate: { numerator: 0, denominator: 2, rate: 0 },
      runtimeMs: { samples: 2, medianMs: 15_000, p90Ms: 18_000 },
    });
    expect(report.recovery).toEqual({
      tasks: 2,
      attempted: 0,
      incidence: { numerator: 0, denominator: 2, rate: 0 },
      outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
      byStartingModel: [
        {
          modelId: "test/reviewer",
          tasks: 2,
          attempted: 0,
          incidence: { numerator: 0, denominator: 2, rate: 0 },
          outcomes: { clean: 0, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
          runtimeMs: { samples: 0, medianMs: null, p90Ms: null },
          attempts: [],
        },
      ],
    });
    const changeGroup = report.tasks.comparisons.find(
      (group) => group.comparison.mode === "change",
    );
    const stateGroup = report.tasks.comparisons.find((group) => group.comparison.mode === "state");
    if (!changeGroup || !stateGroup) throw new Error("Missing comparison groups.");
    const projectKeys = Object.keys(changeGroup.context.projects);
    expect(projectKeys).toHaveLength(1);
    const projectKey = projectKeys[0];
    if (!projectKey) throw new Error("Missing project key.");
    expect(projectKey).not.toContain(cwd);
    expect(changeGroup).toMatchObject({
      comparison: {
        modelId: "test/reviewer",
        effectiveThinkingLevel: "high",
        profile: "standards",
        mode: "change",
        recovery: "none",
      },
      total: 1,
      status: { completed: 1, failed: 0, canceled: 0, timeout: 0 },
      outcomes: { clean: 0, findings: 1, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      failureRate: { numerator: 0, denominator: 1, rate: 0 },
      runtimeMs: { samples: 1, medianMs: 12_000, p90Ms: 12_000 },
      assessments: {
        reported: 1,
        confirmed: 0,
        refuted: 0,
        uncertain: 0,
        unverified: 0,
        missing: 1,
        coverage: { numerator: 0, denominator: 1, rate: 0 },
        decisiveCoverage: { numerator: 0, denominator: 1, rate: 0 },
        confirmationRate: { numerator: 0, denominator: 0, rate: null },
      },
      usefulness: zeroUsefulness,
      context: {
        requestedThinkingLevels: { max: 1 },
        projects: { [projectKey]: 1 },
        deliveries: { foreground: 1 },
        changeSizes: { reviews: 1, files: 1, additions: 1, deletions: 1 },
        assessingModels: {},
      },
    });
    expect(stateGroup).toMatchObject({
      comparison: {
        modelId: "test/reviewer",
        effectiveThinkingLevel: "high",
        profile: null,
        mode: "state",
        recovery: "none",
      },
      total: 1,
      status: { completed: 1, failed: 0, canceled: 0, timeout: 0 },
      outcomes: { clean: 1, findings: 0, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      failureRate: { numerator: 0, denominator: 1, rate: 0 },
      runtimeMs: { samples: 1, medianMs: 18_000, p90Ms: 18_000 },
      assessments: zeroAssessments,
      usefulness: zeroUsefulness,
      context: {
        requestedThinkingLevels: { max: 1 },
        projects: { [projectKey]: 1 },
        deliveries: { foreground: 1 },
        changeSizes: { reviews: 1, files: 1, additions: 1, deletions: 1 },
        assessingModels: {},
      },
    });
    const json = JSON.stringify(report);
    expect(json).not.toContain(cwd);
    expect(json).not.toContain("SECRET");
    expect(json).not.toContain("tracked.txt");
    expect(json).not.toContain("exec-");
    expect(readReviewPilotReport(options)).toEqual(report);
    expect(readFileSync(sessionFile, "utf8")).toBe(before);
  });
});
