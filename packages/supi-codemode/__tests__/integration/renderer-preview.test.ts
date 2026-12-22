import { expect, it } from "vitest";
import { codemodeFixtures } from "../helpers/renderer-fixtures.ts";

it("draws the same failed batch in the compact frame and expanded native view", async () => {
  const fixture = codemodeFixtures["batch-failure"];
  const narrow = await fixture({ width: 24, format: "marked", expanded: false });
  expect(narrow.rendererErrors).toEqual([]);
  expect(narrow.lines.join("\n")).toMatch(/warning.*⚠[\s\S]*1 failed[\s\S]*exit 7/);
  const expanded = await fixture({ width: 100, format: "plain", expanded: true });
  expect(expanded.rendererErrors).toEqual([]);
  expect(expanded.lines.join("\n")).toContain("tools.bash_batch");
  expect(expanded.resultLines.join("\n")).toContain("Check failed");
});

it("renders the screenshot fixture from the current compact renderer", async () => {
  const row = await codemodeFixtures.success({ width: 100, format: "plain", expanded: false });
  expect(row.rendererErrors).toEqual([]);
  expect(row.lines.join("\n")).toMatch(/Check workspace.*✓[\s\S]*✓ git status/);
});
