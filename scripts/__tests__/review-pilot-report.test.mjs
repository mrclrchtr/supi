import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  feedbackEntry,
  findingAssessment,
  pilotEntry,
  pilotReviewRecords,
  pilotTaskObservation,
  reviewFeedbackRecord,
  writeSessionEntries,
} from "../../packages/supi-review/__tests__/helpers/review-pilot.ts";

function fixtureReview(options) {
  const [start, completion] = pilotReviewRecords({
    executionId: options.executionId,
    startedAt: options.startedAt,
    durationMs: options.durationMs,
    projectKey: options.projectKey,
    delivery: options.delivery ?? "foreground",
    changeSize: options.changeSize,
    reviewer: {
      modelId: options.modelId,
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "high",
    },
    tasks: [
      pilotTaskObservation({
        taskId: options.taskId,
        mode: options.mode,
        profile: options.profile,
        findings: options.findings,
        modelId: options.modelId,
      }),
    ],
  });
  const entries = [pilotEntry(start), pilotEntry(completion)];
  if (options.assessingModelId) {
    const feedback = reviewFeedbackRecord(
      options.executionId,
      new Date(Date.parse(options.startedAt) + 60_000).toISOString(),
      [findingAssessment(options.taskId, 0, "confirmed", "relevant")],
      options.assessingModelId,
    );
    entries.push(feedbackEntry(feedback));
  }
  return entries;
}

function runCli(args, options = {}) {
  return spawnSync(process.execPath, ["scripts/review-pilot-report.mjs", ...args], {
    encoding: "utf8",
    ...options,
  });
}

describe("Review pilot report CLI", () => {
  it("prints comparison groups and limits from saved pilot records without evidence", ({
    onTestFinished,
  }) => {
    const dir = mkdtempSync(join(tmpdir(), "review-pilot-cli-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const output = join(dir, "report.json");
    writeSessionEntries(dir, "nested/session.jsonl", [
      ...fixtureReview({
        executionId: "exec-a",
        startedAt: "2026-12-06T10:00:00.000Z",
        durationMs: 12_000,
        projectKey: "project-a",
        modelId: "provider/model-a",
        taskId: "standards",
        mode: "change",
        profile: "standards",
        findings: [{ blocksAcceptance: true, impact: "high" }],
        assessingModelId: "judge/model-a",
      }),
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "SECRET EVIDENCE" }] },
      },
    ]);

    const result = runCli(["--sessions-dir", dir, "--output", output]);

    expect(result.status, result.stderr).toBe(0);
    const report = JSON.parse(readFileSync(output, "utf8"));
    expect(report.scope).toEqual({ since: null, until: null });
    expect(report.sessions).toEqual({ scanned: 1, withRecords: 1 });
    expect(report.reviews.starts).toBe(1);
    expect(report.reviews.completions).toBe(1);
    expect(report.reviews.runtimeMs).toEqual({ samples: 1, medianMs: 12_000, p90Ms: 12_000 });
    expect(report.tasks.total).toBe(1);
    expect(report.tasks.assessments).toMatchObject({
      reported: 1,
      confirmed: 1,
      missing: 0,
      confirmationRate: { numerator: 1, denominator: 1, rate: 1 },
    });
    expect(report.tasks.context.assessingModels).toEqual({ "judge/model-a": 1 });
    expect(report.tasks.comparisons).toHaveLength(1);
    expect(report.tasks.comparisons[0].comparison).toEqual({
      modelId: "provider/model-a",
      effectiveThinkingLevel: "high",
      profile: "standards",
      mode: "change",
      recovery: "none",
    });
    expect(report.limits.join(" ")).toMatch(/No recall/);
    expect(report.limits.join(" ")).toMatch(/No objective accuracy/);

    expect(result.stdout).toContain("Review pilot report (all time)");
    expect(result.stdout).toContain("provider/model-a");
    expect(result.stdout).toContain("Comparison groups:");
    expect(result.stdout).toContain("Limits:");
    expect(result.stdout).toContain("No recall");
    expect(result.stdout + JSON.stringify(report)).not.toContain("SECRET EVIDENCE");
  });

  it("selects the session source and Review start window", ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), "review-pilot-cli-window-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const sessionsDir = join(root, "selected");
    const otherSessionsDir = join(root, "other");
    const output = join(root, "report.json");
    writeSessionEntries(
      sessionsDir,
      "a.jsonl",
      fixtureReview({
        executionId: "exec-a",
        startedAt: "2026-12-06T10:00:00.000Z",
        durationMs: 12_000,
        projectKey: "project-a",
        modelId: "provider/model-a",
        taskId: "standards",
        mode: "change",
        profile: "standards",
        findings: [{ blocksAcceptance: true, impact: "high" }],
      }),
    );
    writeSessionEntries(
      sessionsDir,
      "b.jsonl",
      fixtureReview({
        executionId: "exec-b",
        startedAt: "2026-12-07T10:00:00.000Z",
        durationMs: 6_000,
        projectKey: "project-b",
        modelId: "provider/model-b",
        taskId: "custom",
        mode: "state",
        profile: null,
        findings: [],
        delivery: "background",
      }),
    );
    writeSessionEntries(otherSessionsDir, "other.jsonl", [
      ...fixtureReview({
        executionId: "exec-other",
        startedAt: "2026-12-07T11:00:00.000Z",
        durationMs: 5_000,
        projectKey: "project-other",
        modelId: "provider/model-other",
        taskId: "standards",
        mode: "change",
        profile: "standards",
        findings: [],
      }),
    ]);

    const result = runCli(
      [
        "--sessions-dir",
        sessionsDir,
        "--since",
        "2026-12-07T00:00:00Z",
        "--until",
        "2026-12-08T00:00:00Z",
        "--output",
        output,
      ],
      { env: { ...process.env, PI_CODING_AGENT_SESSION_DIR: otherSessionsDir } },
    );

    expect(result.status, result.stderr).toBe(0);
    const report = JSON.parse(readFileSync(output, "utf8"));
    expect(report.scope).toEqual({
      since: "2026-12-07T00:00:00.000Z",
      until: "2026-12-08T00:00:00.000Z",
    });
    expect(report.reviews.starts).toBe(1);
    expect(report.reviews.completions).toBe(1);
    expect(report.tasks.total).toBe(1);
    expect(report.tasks.outcomes.clean).toBe(1);
    expect(report.tasks.comparisons).toHaveLength(1);
    expect(report.tasks.comparisons[0].comparison).toMatchObject({
      modelId: "provider/model-b",
      effectiveThinkingLevel: "high",
      profile: null,
      mode: "state",
      recovery: "none",
    });
    expect(result.stdout).toContain("provider/model-b");
    expect(result.stdout).toContain("(custom)");
    expect(result.stdout + JSON.stringify(report)).not.toContain("provider/model-a");
    expect(result.stdout + JSON.stringify(report)).not.toContain("provider/model-other");
  });

  it("rejects invalid dates before scanning", () => {
    const result = runCli(["--since", "not-a-date"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Invalid --since");
  });
});
