import { expect, it } from "vitest";
import { consultingRunFixtures } from "../helpers/renderer-fixtures.ts";

it("identifies the inherited model even if the follow-up fails", async () => {
  const row = await consultingRunFixtures.failure({ width: 80, format: "plain", expanded: false });
  expect(row.rendererErrors).toEqual([]);
  expect(row.resultLines.join("\n")).toMatch(/Consultation failed.*gemini-4-hydrogen-low/);
});
