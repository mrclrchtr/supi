import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Processes } from "../../session.ts";
import type { parameters } from "./input.ts";
import { parseLines, readRange, selectLines } from "./lines.ts";
import { processResult } from "./result.ts";

/** Stream only retained snapshots while waiting. Fetch missing history once for the final view. */
export function createExecute(session: Processes): ToolDefinition<typeof parameters>["execute"] {
  // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
  return async (_id, { processId, wait, lines }, signal, update, ctx) => {
    const selection = parseLines(lines);
    const direction = selection && "from" in selection ? "head" : "tail";
    const view = await session.result(
      processId,
      wait,
      update && ((snapshot) => update(processResult(selectLines(snapshot, selection), direction))),
    );
    if (
      view.truncated &&
      selection &&
      "from" in selection &&
      (!view.firstLine || selection.from < view.firstLine)
    ) {
      return processResult(await readRange(view, selection, ctx, signal), direction);
    }
    return processResult(selectLines(view, selection), direction);
  };
}
