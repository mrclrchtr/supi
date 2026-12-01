// Long line limit — cuts very long lines in results of Pi's bash tool.
//
// Pi's bash keeps the last 2000 lines or 50 kB of an output and has no limit per line, so one
// line of bundled or minified code fills the result; Pi's grep tool cuts lines at 500 characters.
// In the session logs such lines were the largest single cost of `bash`. With the limit no run of
// the `reduce` tasks was flooded (30 of 30 solved) at about a quarter of the cost; without it
// 40 of 40 runs were, whatever the prompt said (`truncate-v1` in
// docs/ops/tool-fallback-bench/output-size.md).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Longest line a bash result keeps, including the marker of a cut line. */
export const MAX_LINE_CHARS = 2000;

/** Room kept for the marker, so a cut line never exceeds the limit and is not cut twice. */
const MARKER_ROOM = 32;

/** Cut every line of `text` to {@link MAX_LINE_CHARS} and count the lines that were cut. */
export function limitLines(text: string): { text: string; cut: number } {
  let cut = 0;
  const lines = text.split("\n").map((line) => {
    if (line.length <= MAX_LINE_CHARS) return line;
    cut++;
    const kept = MAX_LINE_CHARS - MARKER_ROOM;
    return `${line.slice(0, kept)} … [+${line.length - kept} characters]`;
  });
  return { text: cut > 0 ? lines.join("\n") : text, cut };
}

/** Note that follows a result with cut lines; it says how to see more of such a line. */
export function cutNote(count: number): string {
  return `[${count} ${count === 1 ? "line" : "lines"} longer than ${MAX_LINE_CHARS} characters ${count === 1 ? "was" : "were"} cut. To see more of such a line, print a part of it, for example with \`rg -o\` or \`cut -c\`.]`;
}

/**
 * Register a `tool_result` hook that cuts lines longer than {@link MAX_LINE_CHARS} in the text
 * of a `bash` result the model called directly, and appends {@link cutNote}. Calls made by
 * another tool, such as `tools.bash` in a codemode script, keep their full lines: the script
 * filters them. Repeated registrations in one session are harmless, because a cut line fits the
 * limit.
 */
export function registerLongLineLimit(pi: ExtensionAPI): void {
  pi.on("tool_result", (event) => {
    if (event.toolName !== "bash" || event.parentToolCallId !== undefined) return;
    let cut = 0;
    const content = event.content.map((block) => {
      if (block.type !== "text") return block;
      const limited = limitLines(block.text);
      cut += limited.cut;
      return { ...block, text: limited.text };
    });
    if (cut === 0) return;
    return { content: [...content, { type: "text" as const, text: `\n${cutNote(cut)}` }] };
  });
}
