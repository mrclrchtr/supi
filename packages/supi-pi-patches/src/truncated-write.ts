import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * A whole line that matches one of the continuation notes Pi's `read` appends to a shortened
 * result: `[12 more lines in file. Use offset=31 to continue.]` or
 * `[Showing lines 1-2000 of 4200 (50KB limit). Use offset=2001 to continue.]`.
 */
const READ_NOTE =
  /^\[(?:\d+ more lines in file|Showing lines \d+-\d+ of \d+(?: \([^)\n]*\))?)\. Use offset=\d+ to continue\.\]$/m;

/** Return the 1-based line of the first `read` continuation note in `content`, or undefined. */
export function findReadNote(content: string): number | undefined {
  const match = READ_NOTE.exec(content);
  if (!match) return undefined;
  return content.slice(0, match.index).split("\n").length;
}

/**
 * Register a `tool_call` hook that blocks a `write` whose content holds a `read` continuation
 * note on a line of its own. Such content was built from a shortened `read` result, for example
 * in a codemode script that reads a large file, changes a part, and writes it back; writing it
 * would drop the rest of the file. Calls from a codemode script are checked too. Repeated
 * registrations in one session are harmless.
 */
export function registerTruncatedWriteGuard(pi: ExtensionAPI): void {
  pi.on("tool_call", (event) => {
    if (event.toolName !== "write") return;
    const content = (event.input as { content?: unknown }).content;
    if (typeof content !== "string") return;
    const line = findReadNote(content);
    if (line === undefined) return;
    return {
      block: true,
      reason: `Blocked write: line ${line} of the content is a continuation note of a shortened read result, so the rest of the file would be lost. Change the file with edit, or read it completely with offset before writing it.`,
    };
  });
}
