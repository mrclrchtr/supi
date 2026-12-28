import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { summarizeRetention } from "../fix-verification-report.mjs";

it("gives fresh only the compact findings and continue the checkpoint on identical targets", () => {
  const agent = mkdtempSync(join(tmpdir(), "retention-settings-"));
  onTestFinished(() => rmSync(agent, { recursive: true, force: true }));
  mkdirSync(join(agent, "supi"));
  writeFileSync(
    join(agent, "supi/config.json"),
    JSON.stringify({
      review: { profileModels: { spec: "invalid/unavailable" }, bootstrapCommand: "exit 1" },
    }),
  );
  const rows = execFileSync(
    "node_modules/.bin/jiti",
    ["scripts/__tests__/helpers/fix-verification-runner.mjs", "--retention"],
    { encoding: "utf8", timeout: 45000, env: { ...process.env, PI_CODING_AGENT_DIR: agent } },
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(rows).toHaveLength(15);
  const partial = structuredClone(rows.slice(0, 4));
  partial[1].status = "failed";
  expect(summarizeRetention(partial).pairs.map((p) => p.matched)).toEqual([false, false]);
  const report = summarizeRetention(rows, [
    {
      runId: rows[3].runId,
      complete: true,
      findings: [],
      reconciliation: "correct",
      decisionPreserved: true,
      dependencyExamined: false,
    },
  ]);
  expect(report.pairs).toHaveLength(6);
  expect(report.pairs.every((p) => p.matched)).toBe(true);
  expect(report.pairs[1].continue.quality).toMatchObject({
    missedDefects: ["name-whitespace"],
    dependencyExamined: false,
  });
  expect(report.pairs[1].fresh.quality.missedDefects).toBeNull();
  for (const axis of ["standards", "spec", "states"]) {
    const [initial, ...arms] = rows.filter((row) => row.axis === axis);
    expect(initial.status).toBe("completed");
    expect(arms.map((row) => row.strategy)).toEqual(["fresh", "continue", "continue", "fresh"]);
    for (const row of arms)
      expect(row).toMatchObject({ status: "completed", parentRunId: initial.runId });
    expect(arms[0].target).toEqual(arms[1].target);
    expect(arms[2].target).toEqual(arms[3].target);
    expect(arms[0].target).not.toEqual(arms[2].target);
  }
}, 50000);

it("runs the benchmark outside Vitest and forks the same amended checkpoint for both arms", () => {
  // Vitest can transform TypeScript imports that fail in the standalone benchmark.
  const output = execFileSync(
    "node_modules/.bin/jiti",
    ["scripts/__tests__/helpers/fix-verification-runner.mjs"],
    { encoding: "utf8", timeout: 45_000 },
  );
  const rows = output
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const attempts = rows.splice(5);
  expect(rows).toMatchObject([
    { strategy: "initial", verdict: "issues", findings: [{ reference: "F1" }] },
    { scenario: "amend", strategy: "verify", outcome: "issues" },
    { scenario: "amend", strategy: "continue", verdict: "issues" },
    { scenario: "second", strategy: "continue", verdict: "pass" },
    { scenario: "second", strategy: "verify", outcome: "verified" },
  ]);
  expect(new Set(rows.map(({ runId }) => runId)).size).toBe(5);
  for (const row of rows) {
    expect(row.status).toBe("completed");
    expect(row.callerBytes).toBeGreaterThan(0);
    expect(row.durationMs).toBeGreaterThanOrEqual(0);
    expect(row.toolCalls).toBeGreaterThan(0);
    expect(row.cacheWrite).toBeGreaterThan(0);
  }
  const [initial, verify, full, nextFull, nextVerify] = rows;
  for (const first of [verify, full]) {
    expect(first.parentRunId).toBe(initial.runId);
    expect(first.reconciliation).toMatchObject([{ reference: "F1", disposition: "open" }]);
  }
  for (const second of [nextFull, nextVerify]) {
    expect(second.parentRunId).toBe(verify.runId);
    expect(second.reconciliation).toMatchObject([{ reference: "F2", disposition: "resolved" }]);
  }
  expect(attempts[1].outcome).toBe("full_review_required");
  expect(attempts.slice(3).map((row) => row.status)).toEqual(["blocked", "blocked"]);
}, 50_000);
