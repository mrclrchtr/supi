import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export const sourceSchema = Type.Object({ code: Type.String() });

/** Pair a failed result with its preceding request, never another branch or a successful call. */
export function failedSource(branch: SessionEntry[], id: string) {
  let index = branch.length;
  while (index > 0) {
    const entry = branch[--index];
    if (
      entry.type === "message" &&
      entry.message.role === "toolResult" &&
      entry.message.toolCallId === id
    )
      break;
  }
  const result = branch[index];
  if (
    result?.type !== "message" ||
    result.message.role !== "toolResult" ||
    result.message.toolCallId !== id ||
    result.message.toolName !== "codemode" ||
    !result.message.isError
  )
    throw new Error("Expected a failed Codemode call on this branch");
  for (let cursor = index - 1; cursor >= 0; cursor--) {
    const entry = branch[cursor];
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const { message } = entry;
    const block = message.content.find(
      (item) => item.type === "toolCall" && item.name === "codemode" && item.id === id,
    );
    if (block?.type !== "toolCall" || typeof block.arguments.code !== "string") continue;
    return {
      content: [{ type: "text" as const, text: "Failed script source available." }],
      structuredContent: { code: block.arguments.code },
      details: undefined,
    };
  }
  throw new Error("No matching failed Codemode call on this branch");
}
