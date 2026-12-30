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
  async (id, { commands, output }, signal, _update, ctx) => {
    const batch = await runBatch(
      commands,
      signal,
      async (args) => {
        const { result, durationMs, isError } = await ctx.executeTool("bash", args, { signal });
        const data = result.structuredContent;
        return {
          data: data && typeof data === "object" && "exit_code" in data ? data : undefined,
          message: result.content.find((block) => block.type === "text")?.text ?? "",
          refused: isError && durationMs === undefined && !signal?.aborted,
        };
      },
      output,
    );
    history?.remember(id, commands, batch);
    return batchToolResult(batch);
  };

type BashCall = (args: {
  command: string;
  timeout?: number;
}) => Promise<{ data?: Record<string, unknown>; message: string; refused?: boolean }>;

/** Validate the entire batch before any side effects. JS lengths count UTF-16 code units. */
function fullOutputLimit(commands: Static<typeof parameters>["commands"]) {
  if (commands.length > 8) throw new Error("Full output supports at most 8 commands.");
  for (const entry of commands) {
    const { command, label } = typeof entry === "string" ? { command: entry } : entry;
    if (command.length > 16_384)
      throw new Error("Maximum command length for full output: 16384 UTF-16 code units.");
    if (label && label.length > 256)
      throw new Error("Maximum label length for full output: 256 UTF-16 code units.");
  }
  return Math.floor(131_072 / commands.length);
}

/** Start independent calls together. Cancellation stops new calls but preserves settled exits. */
export async function runBatch(
  commands: Static<typeof parameters>["commands"],
  signal: AbortSignal | undefined,
  bash: BashCall,
  output: Static<typeof parameters>["output"] = "compact",
): Promise<Batch> {
  const limit = output === "full" ? fullOutputLimit(commands) : undefined;
  const results = await Promise.all(
    commands.map(async (entry, index) => {
      const { label, ...args } = typeof entry === "string" ? { command: entry } : entry;
      const id = { index, ...(label !== undefined && { label }) };
      if (signal?.aborted) return { ...id, status: "failed" as const, reason: "aborted" as const };
      const { data, message, refused } = await bash(args);
      if (refused) return { ...id, status: "rejected" as const };
      return { ...id, ...commandResult(data, message, limit) };
    }),
  );
  return { results, ...(signal?.aborted && { aborted: true as const }) };
}
