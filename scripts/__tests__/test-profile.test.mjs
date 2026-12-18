import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { formatReport, matchingRows, profileOptions, summarizeRuns } from "../test-profile.mjs";

function file(name, ...durations) {
  return {
    name,
    startTime: 100,
    endTime: 100 + durations.reduce((sum, duration) => sum + duration, 0),
    assertionResults: durations.map((duration) => ({
      fullName: "same title",
      status: "passed",
      duration,
    })),
  };
}

const run = (...testResults) => ({ testResults, metrics: { wallMs: 100 } });

describe("Vitest profiles", () => {
  it("ranks packages and files separately against all timed assertions before truncation", () => {
    const first = file("/runner/packages/supi-web/a.test.ts", 10, 20);
    first.assertionResults.push({ status: "skipped" });
    const report = run(
      first,
      file("C:\\repo\\packages\\supi-web\\b.test.ts", 25),
      file("scripts/check.test.mjs", 45),
    );
    const options = profileOptions(["--report", "ci.json"]);
    expect(options).toEqual({ report: "ci.json", top: 20 });
    expect(formatReport(report, options.top)).toMatch(/45\.0% +\(workspace\)/);
    const output = formatReport(report, 1);
    expect(output).toMatch(/55\.0% +supi-web/);
    expect(output).toMatch(/45\.0% +scripts\/check.test.mjs/);
    expect(output).not.toContain("a.test.ts");
    expect(() => formatReport(run(file("bad", -1)), 1)).toThrow(/duration/);
  });

  it("aligns reordered files and repeated parameterized titles without counting skips", () => {
    const first = file("a.test.ts", 9, 20);
    first.assertionResults.push({ fullName: "pending", status: "skipped" });
    const { tests, fileTimes } = summarizeRuns([
      run(first, file("b.test.ts", 2)),
      run(file("b.test.ts", 3), file("a.test.ts", 1, 10)),
    ]);
    expect(tests).toHaveLength(3);
    expect(tests.map((test) => test.samplesMs)).toEqual([
      [20, 10],
      [9, 1],
      [2, 3],
    ]);
    expect(tests[0].medianMs).toBe(15);
    expect(fileTimes[0].samplesMs).toEqual([29, 11]);
  });

  it("reports the middle sample rather than averaging in a slow outlier", () => {
    const { tests } = summarizeRuns([8, 100, 2].map((ms) => run(file("a.test.ts", ms))));
    expect(tests[0]).toMatchObject({ medianMs: 8, minMs: 2, maxMs: 100 });
  });

  it("rejects missing samples and changes of case despite equal test counts", () => {
    const baseline = run(file("a.test.ts", 4));
    const renamed = file("a.test.ts", 1);
    renamed.assertionResults[0].fullName = "another case";
    for (const other of [
      run(),
      run(file("a.test.ts")),
      run(renamed),
      run(file("a.test.ts", 1, 2)),
    ]) {
      expect(() => summarizeRuns([baseline, other])).toThrow();
    }
    const current = summarizeRuns([run(renamed)]);
    expect(() => matchingRows(current, summarizeRuns([baseline]))).toThrow(/Different tests/);
  });

  it("rejects invalid budgets, unsupported baselines and forwarded Vitest flags", () => {
    for (const args of [
      ["--top", "2"],
      ["--report", "ci.json", "--top", "0"],
      ["--report", "ci.json", "--runs", "3"],
      ["--report", "ci.json", "filter"],
      ["--workers", "0"],
      ["--runs", "1.5"],
      ["--compare", "HEAD"],
      ["--", "--watch"],
    ]) {
      expect(() => profileOptions(args)).toThrow(/test:profile/);
    }
  });

  it("fails before starting Vitest on invalid input", () => {
    const result = spawnSync(process.execPath, ["scripts/test-profile.mjs", "--runs", "0"], {
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("pnpm test:profile");
  });
});
