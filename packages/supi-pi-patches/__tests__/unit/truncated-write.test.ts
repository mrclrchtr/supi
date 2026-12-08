import { createPiMock, getHandlerOrThrow } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import { registerTruncatedWriteGuard } from "../../src/truncated-write.ts";

async function callWrite(input: Record<string, unknown>, toolName = "write") {
  const pi = createPiMock();
  registerTruncatedWriteGuard(pi);
  const handler = getHandlerOrThrow(pi, "tool_call");
  return (await handler({ toolName, input, parentToolCallId: "c1" } as never, {} as never)) as
    | { block: true; reason: string }
    | undefined;
}

describe("registerTruncatedWriteGuard", () => {
  it.each([
    "[2212 more lines in file. Use offset=31 to continue.]",
    "[Showing lines 1-2000 of 4200. Use offset=2001 to continue.]",
    "[Showing lines 1-1500 of 4200 (50.0KB limit). Use offset=1501 to continue.]",
  ])("blocks content that holds the read note %s", async (note) => {
    const result = await callWrite({
      path: "CHANGELOG.md",
      content: `# Log\n\n## [2.0.0]\n\n${note}\n## [1.0.0]\n`,
    });
    expect(result?.block).toBe(true);
    expect(result?.reason).toContain("line 5");
  });

  it("lets complete content, quoted notes, and other tools through", async () => {
    expect(await callWrite({ path: "a.md", content: "# Log\n\n## [1.0.0]\n" })).toBeUndefined();
    const quoted = 'expect(text).toContain("[3 more lines in file. Use offset=4 to continue.]");\n';
    expect(await callWrite({ path: "a.test.ts", content: quoted })).toBeUndefined();
    const note = "[3 more lines in file. Use offset=4 to continue.]";
    expect(await callWrite({ path: "a.md", oldText: "x", newText: note }, "edit")).toBeUndefined();
  });
});
