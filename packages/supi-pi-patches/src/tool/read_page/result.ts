import type { ExtensionToolContext, ReadToolDetails } from "@earendil-works/pi-coding-agent";
import { type Static, Type } from "typebox";

export const pageSchema = Type.Object({
  text: Type.String(),
  hasMore: Type.Boolean({
    description:
      "True only when nextOffset can advance the read. Check reason for oversized lines.",
  }),
  nextOffset: Type.Optional(Type.Integer({ minimum: 1 })),
  reason: Type.Union([
    Type.Literal("lines"),
    Type.Literal("bytes"),
    Type.Literal("limit"),
    Type.Literal("oversized"),
    Type.Literal("eof"),
  ]),
});

type ReadResult = Awaited<ReturnType<ExtensionToolContext["executeTool"]>>["result"];

/** Never return hidden details as text: a result hook may have redacted the visible read. */
export function pageResult(result: ReadResult, offset: number, limit?: number) {
  const [block] = result.content;
  if (result.content.length !== 1 || block?.type !== "text")
    throw new Error("read_page requires a text file");
  const cut = (result.details as ReadToolDetails | undefined)?.truncation;
  let page: Static<typeof pageSchema>;
  if (cut?.firstLineExceedsLimit) {
    page = { text: "", hasMore: false, reason: "oversized" };
  } else {
    const source = cut?.truncated ? cut.content : block.text;
    if (!block.text.startsWith(source))
      throw new Error("Read text and truncation metadata disagree");
    const lines = source.split("\n");
    if (limit !== undefined && limit < lines.length) {
      page = {
        text: lines.slice(0, limit).join("\n"),
        hasMore: true,
        nextOffset: offset + limit,
        reason: "limit",
      };
    } else if (cut?.truncated && cut.truncatedBy) {
      page = {
        text: source,
        hasMore: true,
        nextOffset: offset + cut.outputLines,
        reason: cut.truncatedBy,
      };
    } else page = { text: source, hasMore: false, reason: "eof" };
  }
  return {
    content: [{ type: "text" as const, text: page.reason }],
    structuredContent: page,
    details: undefined,
  };
}
