import { expect, it } from "vitest";
import { reviewRunFixtures } from "../helpers/renderer-fixtures.ts";

it("shows both assigned reviewers on a narrow background receipt", async () => {
  const row = await reviewRunFixtures.mixed({ width: 32, format: "plain", expanded: false });
  expect(row.rendererErrors).toEqual([]);
  const text = row.resultLines.join(" ").replace(/\s+/g, " ");
  expect(text).toContain("spec: demo/checker");
  expect(text).toContain("states: demo/analyst");
});
