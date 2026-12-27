import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Static } from "typebox";
import type { parameters } from "./input.ts";
import { batchToolResult, commandResult } from "./result.ts";
import type { BatchHistory } from "./status.ts";
import type { Batch } from "./structured.ts";

/** Pi omits durationMs for refused or invalid calls that never entered the tool. */
export const executeBatch =
  (history?: BatchHistory): ToolDefinition<typeof parameters>["execute"] =>
  // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
  async (id, { commands }, signal, _update, ctx) => {
    const batch = await runBatch(commands, signal, async (args) => {
      const { result, durationMs, isError } = await ctx.executeTool("bash", args, { signal });
      const data = result.structuredContent;
      return {
        data: data && typeof data === "object" && "exit_code" in data ? data : undefined,
        message: result.content.find((block) => block.type === "text")?.text ?? "",
        refused: isError && durationMs === undefined && !signal?.aborted,
      };
    });
    history?.remember(id, commands, batch);
    return batchToolResult(batch);
  };

type BashCall = (args: {
  command: string;
  timeout?: number;
}) => Promise<{ data?: Record<string, unknown>; message: string; refused?: boolean }>;

/** Start independent calls together. Cancellation stops new calls but preserves settled exits. */
export async function runBatch(
  commands: Static<typeof parameters>["commands"],
  signal: AbortSignal | undefined,
  bash: BashCall,
): Promise<Batch> {
  const results = await Promise.all(
    commands.map(async (entry, index) => {
      const { label, ...args } = typeof entry === "string" ? { command: entry } : entry;
      const id = { index, ...(label !== undefined && { label }) };
      if (signal?.aborted) return { ...id, status: "failed" as const, reason: "aborted" as const };
      const { data, message, refused } = await bash(args);
      if (refused) return { ...id, status: "rejected" as const };
      return { ...id, ...commandResult(data, message) };
    }),
  );
  return { results, ...(signal?.aborted && { aborted: true as const }) };
}
