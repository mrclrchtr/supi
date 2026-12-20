// Long line limit — cuts very long lines in Pi's bash and codemode results.
//
// Pi's bash keeps the last 2000 lines or 50 kB of an output and has no limit per line, so one
// line of bundled or minified code fills the result; Pi's grep tool cuts lines at 500 characters.
// In the session logs such lines were the largest single cost of `bash`. With the limit no run of
// the `reduce` tasks was flooded (30 of 30 solved) at about a quarter of the cost; without it
// 40 of 40 runs were, whatever the prompt said (`truncate-v1` in
// docs/ops/tool-fallback-bench/output-size.md).

import type { CodemodeToolDetails, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { writeSpillFile } from "@mrclrchtr/supi-core/spill";

/** Longest line a result keeps, including the marker of a cut line. */
export const MAX_LINE_CHARS = 2000;

/** Room kept for the marker, so a cut line never exceeds the limit and is not cut twice. */
const MARKER_ROOM = 32;

/** Cut every line of `text` to {@link MAX_LINE_CHARS} and count the lines that were cut. */
export function limitLines(text: string, keepTail = false): { text: string; cut: number } {
  let cut = 0;
  const lines = text.split("\n").map((line) => {
    if (line.length <= MAX_LINE_CHARS) return line;
    cut++;
    const kept = MAX_LINE_CHARS - MARKER_ROOM;
    // Codemode serializes a returned array on one line. Keep the trailing diagnostics
    // and drop any half of a surrogate pair at either cut.
    const head = keepTail
      ? line.slice(0, kept / 2).replace(/\p{Surrogate}$/u, "")
      : line.slice(0, kept);
    const tail = keepTail ? line.slice(-kept / 2).replace(/^\p{Surrogate}/u, "") : "";
    return `${head} … [+${line.length - head.length - tail.length} characters]${tail}`;
  });
  return { text: cut > 0 ? lines.join("\n") : text, cut };
}

/** Note that follows a result with cut lines; it says how to see more of such a line. */
export function cutNote(count: number): string {
  return `[${count} ${count === 1 ? "line" : "lines"} longer than ${MAX_LINE_CHARS} characters ${count === 1 ? "was" : "were"} cut. To see more of such a line, print a part of it, for example with \`rg -o\` or \`cut -c\`.]`;
}

/** Pi has no spill-error field. Match the complete notice so logs quoting a warning still spill. */
function hasFailedSpillNotice(text: string): boolean {
  return (
    /^Warning: truncated output \(original token count: \d+\)\nTotal output lines: \d+\n\n/.test(
      text,
    ) &&
    /…\d+ tokens truncated…/.test(text) &&
    /\n\n\[Could not save the full output: [^\n]*\]$/.test(text)
  );
}

/**
 * Register a `tool_result` hook that cuts lines longer than {@link MAX_LINE_CHARS} in the text
 * of direct `bash` and `codemode` results. Calls made by another tool, such as `tools.bash`
 * in a codemode script, keep their full lines for filtering. Repeated registrations in one
 * session are harmless, because a cut line fits the limit.
 */
export function registerLongLineLimit(pi: ExtensionAPI): void {
  pi.on("tool_result", (event) => {
    if (event.parentToolCallId !== undefined) return;
    const script = event.toolName === "codemode";
    if (!script && event.toolName !== "bash") return;
    let cut = 0;
    const content = event.content.map((block, index) => {
      // Pi puts the script status and timing in a separate header.
      if (block.type !== "text" || (script && index === 0)) return block;
      const limited = limitLines(block.text, script);
      cut += limited.cut;
      return { ...block, text: limited.text };
    });
    if (cut === 0) return;
    if (!script)
      return { content: [...content, { type: "text" as const, text: `\n${cutNote(cut)}` }] };

    // Pi applies its total budget first and includes the recovery path in its preview.
    const details = event.details as CodemodeToolDetails | undefined;
    const patch = { content, structuredContent: event.structuredContent };
    if (details?.fullOutputPath) return patch;

    // Pi adds a label before each image after truncation, joining it to any preceding
    // text (including a spill failure). Keep these labels only in the preview.
    const original = event.content
      .flatMap((block, index) => {
        if (index === 0 || block.type !== "text") return [];
        if (event.content[index + 1]?.type !== "image") return [block.text];
        const text = block.text.replace(/(?:^|\n)\[Image (?:saved to |\()[^\n]*\]$/, "");
        return text ? [text] : [];
      })
      .join("\n");
    if (hasFailedSpillNotice(original)) return patch;
    try {
      const fullOutputPath = writeSpillFile({
        owner: "pi-patches",
        name: "codemode.txt",
        content: original,
      });
      content.push({ type: "text", text: `\n[Full output: ${fullOutputPath}]` });
      return { ...patch, details: { ...details, fullOutputPath } };
    } catch {
      // Keep the only complete copy available.
      return;
    }
  });
}
