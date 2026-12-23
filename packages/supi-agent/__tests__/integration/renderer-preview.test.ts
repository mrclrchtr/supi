import { expect, it } from "vitest";
import { agentResultFixtures, agentRunFixtures } from "../helpers/renderer-fixtures.ts";

it("keeps the completed model and identifies the pending sibling on collection", async () => {
  const view = { width: 80, format: "plain", expanded: false } as const;
  const run = await agentRunFixtures.success(view);
  const collection = await agentResultFixtures.pending({ ...view, expanded: true });
  for (const row of [run, collection]) {
    expect(row.rendererErrors).toEqual([]);
    expect(row.resultLines.join("\n")).toContain("demo/explorer");
  }
  expect(collection.resultLines.join("\n")).toMatch(/audit.*running.*demo\/analyst/);
});
