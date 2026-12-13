import { createPiMock, getHandlerOrThrow } from "@mrclrchtr/supi-test-utils";
import { expect, it } from "vitest";
import { registerCodemodeBashDiagnostics } from "../../src/codemode-bash.ts";

it("isolates overlapping scripts and bounds diagnostics in call order", async () => {
  const pi = createPiMock();
  registerCodemodeBashDiagnostics(pi);
  const start = getHandlerOrThrow(pi, "tool_execution_start");
  const end = getHandlerOrThrow(pi, "tool_execution_end");
  const result = getHandlerOrThrow(pi, "tool_result");
  const script = { toolName: "codemode", content: [], isError: false };
  for (const toolCallId of ["a", "b"]) {
    await start({ ...script, toolCallId } as never, {} as never);
  }
  for (let index = 12; index > 0; index--) {
    await end(
      {
        toolName: "bash",
        parentToolCallId: "a",
        toolCallId: `a/${index}`,
        isError: true,
        result: { structuredContent: { exit_code: 7 } },
      } as never,
      {} as never,
    );
  }
  expect(await result({ ...script, toolCallId: "b" } as never, {} as never)).toBeUndefined();
  const patch = await result({ ...script, toolCallId: "a" } as never, {} as never);
  expect(patch).toMatchObject({
    content: [{ text: expect.stringMatching(/#1:.*#10:.*2 more/s) }],
  });
});
