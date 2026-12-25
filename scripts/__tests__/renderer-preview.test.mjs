import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("previews one collected follow-up with grouped sources and marked changes at multiple widths", () => {
  const output = execFileSync(
    "node_modules/.bin/jiti",
    [
      "scripts/renderer-preview.mjs",
      "review_run",
      "github-sources",
      "--format",
      "marked",
      "--width",
      "32,120",
    ],
    { encoding: "utf8", timeout: 45000 },
  );
  const [overview, rest] = output.split("--- structuredContent ---\n");
  expect(overview).toContain("agent_result");
  const [json, narrow, wide] = rest.split(/--- \d+ columns ---\n/);
  const report = JSON.parse(json);
  expect(report.complete).toBe(true);
  expect(report.results).toHaveLength(3);
  for (const task of report.results) {
    expect(task.verdict).toBe("pass");
    const [source] = task.issueSources;
    for (const hash of [source.sha256, source.excerptSha256]) {
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
      expect(overview).toContain(hash.slice(0, 12));
      expect(overview).not.toContain(hash);
    }
  }
  expect(overview.match(/https:\/\/github.com\/owner\/repo\/issues\/123/g)).toHaveLength(1);
  expect(narrow).toContain("PASS");
  const [collapsed, expanded] = wide.split("--- expanded ---");
  expect(collapsed).toContain("criteria change");
  expect(expanded).toMatch(/\[dim\].*Acceptance/);
  expect(expanded).toMatch(/\[warning\].*owner\/repo#123/);
}, 50000);
