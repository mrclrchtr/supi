import { expect, it } from "vitest";
import { reviewCollectionFixtures, reviewRunFixtures } from "../helpers/renderer-fixtures.ts";

it.each([reviewRunFixtures.verification, reviewCollectionFixtures.verification])(
  "keeps the ID and eligible actions within two lines at 92 columns",
  async (preview) => {
    const row = await preview({ width: 92, format: "plain", expanded: true });
    expect(row.rendererErrors).toEqual([]);
    const output = row.resultLines.join("\n");
    expect(output).toMatch(
      /conversation: review-00000000-0000-4000-8000-000000000001 *\n +If latest on this branch: continue \(full\) · verify \(partial\)/,
    );
    expect(output.match(/verify \(partial\)/g)).toHaveLength(1);
    expect(output).toContain("PASS");
    const compact = await preview({ width: 92, format: "marked", expanded: false });
    expect(compact.rendererErrors).toEqual([]);
    expect(compact.resultLines.join("\n")).toContain("[accent]Partial · Verified");
  },
);

it("shows both assigned reviewers on a narrow background receipt", async () => {
  const row = await reviewRunFixtures.mixed({ width: 32, format: "plain", expanded: false });
  expect(row.rendererErrors).toEqual([]);
  const text = row.resultLines.join(" ").replace(/\s+/g, " ");
  expect(text).toContain("spec: demo/checker");
  expect(text).toContain("states: demo/analyst");
});
