import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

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
