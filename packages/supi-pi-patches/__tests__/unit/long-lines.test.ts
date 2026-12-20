import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createPiMock, getHandlerOrThrow } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it, vi } from "vitest";
import { cutNote, MAX_LINE_CHARS, registerLongLineLimit } from "../../src/long-lines.ts";

type Block = { type: string; text?: string };

/** Pass a tool result through every registered hook, as Pi chains them. */
async function throughHooks(
  event: { toolName: string; parentToolCallId?: string; content: Block[] },
  registrations = 1,
): Promise<Block[]> {
  const pi = createPiMock();
  for (let index = 0; index < registrations; index++) registerLongLineLimit(pi);
  let content = event.content;
  for (const handler of pi.handlers.get("tool_result") ?? []) {
    const patch = await handler({ ...event, content } as never, {} as never);
    content = (patch as { content?: Block[] } | undefined)?.content ?? content;
  }
  return content;
}

const LONG = "x".repeat(MAX_LINE_CHARS * 3);

describe("registerLongLineLimit", () => {
  it("leaves the original Codemode result intact when it cannot save the full text", async () => {
    const content = [
      { type: "text", text: "header" },
      { type: "text", text: LONG },
    ];
    for (const key of ["TMPDIR", "TMP", "TEMP"])
      vi.stubEnv(key, join(import.meta.filename, "missing"));
    try {
      expect(await throughHooks({ toolName: "codemode", content })).toBe(content);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps Pi's spill failure visible without saving a partial preview as full output", async () => {
    const warning =
      "Warning: truncated output (original token count: 30000)\nTotal output lines: 1";
    const footer = "[Could not save the full output: disk full]";
    const content = [
      { type: "text", text: "header" },
      {
        type: "text",
        text: `${warning}\n\n${LONG}…27000 tokens truncated…${LONG}\n\n${footer}\n[Image (image/png, 68 B) could not be saved: disk full]`,
      },
      { type: "image" },
    ];
    const preview = await throughHooks({ toolName: "codemode", content }, 2);
    expect(preview).toHaveLength(content.length);
    expect(preview[1]?.text).toContain(footer);
    expect(preview[1]?.text).not.toContain(LONG);
  });

  it("keeps images, structured values and whole characters around a Codemode cut", async () => {
    const pi = createPiMock();
    registerLongLineLimit(pi);
    const result = getHandlerOrThrow(pi, "tool_result");
    const image = { type: "image" };
    const original = `a${"😀".repeat(3000)}b`;
    const label = "[Image saved to /tmp/test.png (image/png, 68 B)]";
    const content = [
      { type: "text", text: "header" },
      { type: "text", text: `${original}\n${label}` },
      image,
      { type: "text", text: "cache hit" },
    ];
    const event = { toolName: "codemode", content, structuredContent: { count: 3 } };
    expect(await throughHooks({ ...event, parentToolCallId: "parent" })).toBe(content);
    const patch = (await result(event, {})) as {
      content: Block[];
      details: { fullOutputPath: string };
    };
    expect(patch).toMatchObject({ structuredContent: event.structuredContent });
    expect(patch.content[2]).toBe(image);
    expect(patch.content[1]?.text).toMatch(/^a😀+.*😀+b\n/u);
    expect(patch.content[1]?.text).toContain(label);
    expect(await readFile(patch.details.fullOutputPath, "utf8")).toBe(`${original}\ncache hit`);
    expect(patch.content[1]?.text).not.toMatch(/\p{Surrogate}/u);
  });

  it("counts the whole emoji as omitted when a Bash line would split it", async () => {
    const prefix = "x".repeat(1967);
    const line = `${prefix}🚀${"y".repeat(40)}`;
    const [preview] = await throughHooks({
      toolName: "bash",
      content: [{ type: "text", text: line }],
    });
    expect(preview?.text).toBe(`${prefix} … [+42 characters]`);
  });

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
