import { expect, it } from "vitest";
import { reviewCollectionFixtures, reviewRunFixtures } from "../helpers/renderer-fixtures.ts";

it.each([reviewRunFixtures.verification, reviewCollectionFixtures.verification])(
  "keeps the ID and eligible actions within two lines at 92 columns",
  async (preview) => {
    const row = await preview({ width: 92, format: "plain", expanded: true });
    expect(row.rendererErrors).toEqual([]);
    const output = row.resultLines.join("\n");
    const idLine = row.resultLines.findIndex((line) =>
      line.includes("review-00000000-0000-4000-8000-000000000001"),
    );
    expect(idLine).toBeGreaterThanOrEqual(0);
    const hint = row.resultLines[idLine + 1];
    expect(hint).toMatch(/latest.*branch/i);
    expect(hint).toMatch(/continue.*full/i);
    expect(hint).toMatch(/verify.*partial/i);
    expect(output.match(/\bverify\b/gi)).toHaveLength(1);
    expect(output).toContain("PASS");
    const compact = await preview({ width: 92, format: "marked", expanded: false });
    expect(compact.rendererErrors).toEqual([]);
    expect(compact.resultLines.join("\n")).toContain("[accent]Partial · Verified");
  },
);

it("keeps the short batch handle, model and repeated delivery visible on collection", async () => {
  const row = await reviewCollectionFixtures.verification({
    width: 160,
    format: "marked",
    expanded: false,
  });
  expect(row.rendererErrors).toEqual([]);
  expect(row.lines.join("\n")).toContain("[dim]demo-rev[/dim]");
  const result = row.resultLines.join("\n");
  expect(result).toContain("[accent]provider/reviewer");
  expect(result).toContain("repeat");
  expect(result).not.toContain("Frozen workspace");
});

it("shows both assigned reviewers on a narrow background receipt", async () => {
  const row = await reviewRunFixtures.mixed({ width: 32, format: "plain", expanded: false });
  expect(row.rendererErrors).toEqual([]);
  const text = row.resultLines.join(" ").replace(/\s+/g, " ");
  expect(text).toContain("spec: demo/checker");
  expect(text).toContain("states: demo/analyst");
});
