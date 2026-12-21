import { type BashToolDetails, truncateTail } from "@earendil-works/pi-coding-agent";
import { writeSpillFile } from "@mrclrchtr/supi-core/spill";
import type { View } from "./session.ts";

/** Replace overlapping Pi updates. Only Pi's line counters can locate a clipped snapshot. */
export function liveOutput(view: View, text: string, details?: BashToolDetails) {
  const snapshot = truncateTail(text);
  const truncation = details?.truncation ?? snapshot;
  // truncateTail joins clipped rows without their final terminator. Restore
  // it for a trailing blank row so selectors and matchers don't discard it.
  view.output =
    truncation.truncated &&
    truncation.outputLines > 0 &&
    (!snapshot.content || snapshot.content.endsWith("\n"))
      ? `${snapshot.content}\n`
      : snapshot.content;
  view.truncated = truncation.truncated;
  view.full_output_path = details?.fullOutputPath;
  view.full_output_error = details?.fullOutputError;
  // A partial oversized line is a tail preview, never an absolute range.
  view.firstLine = truncation.lastLinePartial
    ? undefined
    : truncation.totalLines - truncation.outputLines + 1;
}

/** Only spill complete, post-hook output. Bash details may still point to unfiltered data. */
function withSpill(view: View): View {
  if (view.truncated || view.full_output_path || view.full_output_error) return { ...view };
  try {
    const path = writeSpillFile({ owner: "processes", name: "output.txt", content: view.output });
    return { ...view, full_output_path: path };
  } catch (error) {
    return { ...view, full_output_error: String(error) };
  }
}

/** Settlement owns the spill decision for every later selection. Keep Bash's post-hook
 * reference or save error; otherwise spill only complete filtered output, never a tail. */
export function settledOutput(view: View): View {
  // Match Pi Bash's programmatic budget even if a hook replaces the entire output.
  const maxBytes = 1024 * 1024;
  if (Buffer.byteLength(view.output) <= maxBytes) {
    return truncateTail(view.output).truncated ? withSpill(view) : view;
  }
  const bytes = Buffer.from(view.output);
  let start = bytes.length - maxBytes;
  while ((bytes[start] & 0xc0) === 0x80) start++;
  return { ...withSpill(view), truncated: true, output: bytes.toString("utf8", start) };
}
