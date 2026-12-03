import { describe, expect, it } from "vitest";
import { failedTestFiles, runnerLoadSummary } from "../ci-failed-log.mjs";

describe("ci-failed-log extraction", () => {
  it("names failing files from project-prefixed and package-rooted Vitest lines", () => {
    const lines = [
      " FAIL   servers  packages/supi-lsp/__tests__/integration/a.test.ts > suite > test",
      " FAIL  __tests__/acceptance/java.acceptance.ts > Java real-server acceptance",
      " FAIL  __tests__/acceptance/java.acceptance.ts > Java real-server acceptance > other",
      "Error: something failed in packages/ignored.test.ts",
    ];
    expect(failedTestFiles(lines)).toEqual([
      "packages/supi-lsp/__tests__/integration/a.test.ts",
      "__tests__/acceptance/java.acceptance.ts",
    ]);
  });

  it("finds the runner-load average among the job's log lines", () => {
    const lines = [
      "03:05:20   2.5                0.6",
      "Average 1.2 of 4 cores busy (30%); 3% at 90%.",
    ];
    expect(runnerLoadSummary(lines)).toBe(lines[1]);
    expect(runnerLoadSummary(["no samples"])).toBeUndefined();
  });
});
