import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { reviewHistory } from "../review-history.mjs";

function report(day, changes = {}) {
  const task = { id: "private-id", profile: "states", mode: "change" };
  return {
    type: "message",
    timestamp: `2026-01-${String(day).padStart(2, "0")}T12:00:00Z`,
    message: {
      role: "toolResult",
      toolName: "review_run",
      toolCallId: `call-${day}`,
      details: {
        kind: "review-batch",
        snapshot: { diffHash: `diff-${day}` },
        review: { tasks: [task] },
        results: [
          {
            taskId: task.id,
            status: "completed",
            mode: "change",
            findings: [{ title: "private-title" }],
            checkpoint: { assignment: { repositoryRoot: "/private/project-wt2" } },
            usage: { totalTokens: day, cost: { total: 0, totalFromProvider: false } },
            ...changes,
          },
        ],
      },
    },
  };
}

function history(entries, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "review-history-"));
  try {
    writeFileSync(
      join(dir, "session.jsonl"),
      entries.map((entry) => JSON.stringify(entry)).join("\n"),
    );
    return reviewHistory(dir, options);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("counts a collected background review once, excluding partial and repeated reads without exposing content", () => {
  const collected = report(2);
  collected.message.toolName = "agent_result";
  Object.assign(collected.message.details, { batchId: "batch", complete: true });
  const partial = structuredClone(collected);
  partial.message.details.complete = false;
  partial.message.details.results[0].usage.totalTokens = 900;
  const repeat = structuredClone(collected);
  repeat.message.toolCallId = "repeat";
  const result = history([report(1), partial, collected, repeat]);
  expect(result.reviews.map((row) => row.delivery)).toEqual(["foreground", "background"]);
  expect(result.tokens).toMatchObject({ total: 3, median: 1.5 });
  expect(result.cost.samples).toBe(0);
  expect(result.findings).toBe(2);
  expect(JSON.stringify(result)).not.toContain("private");
});

it("keeps expensive tasks in the total and flags them without treating missing usage as zero", () => {
  const entries = [1, 2, 3, 4, 5, 6, 30].map((day) => report(day));
  entries.push(report(31, { usage: undefined }));
  expect(history(entries).tokens).toEqual({
    samples: 7,
    total: 51,
    median: 4,
    max: 30,
    highOutliers: [30],
  });
});

it("filters by checkout family, delivery window and profile, separating continuations and verification", () => {
  const followUp = report(3, { usage: { totalTokens: 10, cost: { total: 0.25 } } });
  followUp.message.details.results[0].checkpoint.parentCheckpointId = "parent";
  const other = report(4);
  other.message.details.results[0].checkpoint.assignment.repositoryRoot = "/other/project";
  const spec = report(5);
  spec.message.details.review.tasks[0].profile = "spec";
  const result = history(
    [
      report(1),
      report(2),
      followUp,
      other,
      spec,
      report(6, { assessment: "verification" }),
      report(7),
    ],
    {
      repo: "/private/project",
      profile: "states",
      since: Date.parse("2026-01-02T12:00Z"),
      until: Date.parse("2026-01-07T12:00Z"),
    },
  );
  expect(result.reviews.flatMap((row) => row.tasks.map((task) => task.round))).toEqual([
    "initial",
    "continue",
    "verify",
  ]);
  expect(result.cost).toMatchObject({ samples: 1, total: 0.25 });
});

it("samples a custom change profile using the available sibling checkpoint in a mixed review", () => {
  const mixed = report(1);
  const { review, results } = mixed.message.details;
  review.tasks[0].profile = "private-profile";
  review.tasks.unshift({ id: "audit", mode: "state" });
  results.unshift({ taskId: "audit", status: "completed", mode: "state", findings: [] });
  const entries = [{ type: "session", cwd: "/private/project/sub" }, mixed];
  const options = { repo: "/private/project", sample: 1 };
  const selected = history(entries, { ...options, profile: "private-profile" });
  expect(selected.findings).toBe(1);
  expect(JSON.stringify(selected)).not.toContain("private-profile");
  expect(history(entries, { ...options, profile: "states" }).findings).toBeNull();
});

it.each([
  [["--sample", "0"], "--sample must"],
  [["--since", "2026-03-01", "--until", "2026-02-01"], "--since must"],
  [["--profile", ""], "--profile must"],
])("rejects invalid CLI options %j before scanning sessions", (args, reason) => {
  const run = spawnSync(process.execPath, ["scripts/review-history.mjs", ...args], {
    encoding: "utf8",
    env: { ...process.env, PI_CODING_AGENT_SESSION_DIR: "missing-sessions" },
  });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain(reason);
});

it("samples distinct initial changes over elapsed time, not by finding count or session density", () => {
  const duplicate = report(16);
  duplicate.message.details.snapshot.diffHash = "diff-1";
  const entries = [
    report(31),
    report(1),
    report(2),
    report(3),
    duplicate,
    report(15, { findings: [] }),
    report(17, { assessment: "verification" }),
  ];
  const result = history(entries, { sample: 3 });
  expect(result.reviews.map((row) => row.tasks[0].tokens)).toEqual([1, 15, 31]);
  expect(result.findings).toBe(2);
  expect(result.tokens).toMatchObject({ median: 15, max: 31, total: 47 });
  expect(history(entries.reverse(), { sample: 3 })).toEqual(result);
});
