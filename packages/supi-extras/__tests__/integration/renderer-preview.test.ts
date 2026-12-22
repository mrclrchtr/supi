import { expect, it } from "vitest";
import { bashFixtures } from "../helpers/renderer-fixtures.ts";

it("shows a simulated Bash timer before output and a completed Land result afterwards", async () => {
  const view = { width: 80, format: "plain", expanded: false } as const;
  const running = await bashFixtures.running(view);
  expect(running.running?.applied).toBe(true);
  expect(running.lines.join("\n")).toMatch(/devkit land.*supi-wt2.*2s/);
  const final = await bashFixtures.success(view);
  expect(final.rendererErrors).toEqual([]);
  expect(final.lines.join("\n")).toMatch(/✓.*devkit land.*supi-wt2/);
});
