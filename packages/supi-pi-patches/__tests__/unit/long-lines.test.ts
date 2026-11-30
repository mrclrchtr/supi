import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import { cutNote, MAX_LINE_CHARS, registerLongLineLimit } from "../../src/long-lines.ts";

type Block = { type: string; text?: string };

/** Pass a tool result through every registered hook, as Pi chains them. */
async function throughHooks(
  event: { toolName: string; parentToolCallId?: string; content: Block[] },
  registrations = 1,
): Promise<Block[]> {
  const pi = createPiMock();
  for (let index = 0; index < registrations; index++) registerLongLineLimit(pi as never);
  let content = event.content;
  for (const handler of pi.handlers.get("tool_result") ?? []) {
    const patch = await handler({ ...event, content } as never, {} as never);
    content = (patch as { content?: Block[] } | undefined)?.content ?? content;
  }
  return content;
}

const LONG = "x".repeat(MAX_LINE_CHARS * 3);

describe("registerLongLineLimit", () => {
  it("cuts long lines of a bash result once and says how to see more", async () => {
    const image = { type: "image" };
    const content = await throughHooks(
      { toolName: "bash", content: [{ type: "text", text: `short\n${LONG}\nlast` }, image] },
      2,
    );
    const lines = (content[0]?.text ?? "").split("\n");
    expect(lines[0]).toBe("short");
    expect(lines[1]).toHaveLength(
      MAX_LINE_CHARS - 32 + ` … [+${LONG.length - (MAX_LINE_CHARS - 32)} characters]`.length,
    );
    expect(lines[1]?.length).toBeLessThanOrEqual(MAX_LINE_CHARS);
    expect(lines[2]).toBe("last");
    expect(content.slice(1)).toEqual([image, { type: "text", text: `\n${cutNote(1)}` }]);
  });

  it("leaves short results, other tools, and calls from a script alone", async () => {
    const short = [{ type: "text", text: "y".repeat(MAX_LINE_CHARS) }];
    expect(await throughHooks({ toolName: "bash", content: short })).toBe(short);
    const long = [{ type: "text", text: LONG }];
    expect(await throughHooks({ toolName: "read", content: long })).toBe(long);
    expect(await throughHooks({ toolName: "bash", parentToolCallId: "c1", content: long })).toBe(
      long,
    );
  });
});
