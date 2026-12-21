import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { isLive, type View } from "../../session.ts";

/** Validated selection; absolute ranges are one-based and inclusive. */
export type Lines = { last: number } | { from: number; to?: number };

/** Check cross-field constraints before waiting for a command. */
export function parseLines(lines?: {
  last?: number;
  from?: number;
  to?: number;
}): Lines | undefined {
  if (lines === undefined) return;
  const { last, from, to } = lines;
  if (
    last !== undefined &&
    Number.isSafeInteger(last) &&
    last >= 0 &&
    from === undefined &&
    to === undefined
  )
    return { last };
  if (
    last === undefined &&
    from !== undefined &&
    Number.isSafeInteger(from) &&
    from > 0 &&
    (to === undefined || (Number.isSafeInteger(to) && to >= from))
  )
    return { from, to };
  throw new Error("Expected lines.last >= 0 or lines.from >= 1 with optional to >= from");
}

function unavailable(view: View, reason: string): View {
  return { ...view, output: "", output_notice: `Range unavailable: ${reason}` };
}

/** Pi's structured Bash output can contain a gap between head and tail. Never index across it. */
export async function readRange(
  view: View,
  { from, to }: { from: number; to?: number },
  ctx: ExtensionToolContext,
  signal?: AbortSignal,
): Promise<View> {
  const path = view.full_output_path;
  if (!path) return unavailable(view, view.full_output_error ?? "no Bash spill");
  try {
    const { result, isError } = await ctx.executeTool(
      "read",
      {
        path,
        offset: from,
        ...(to !== undefined && { limit: to - from + 1 }),
      },
      { signal },
    );
    if (isError) return unavailable(view, "session read denied or failed");
    const page = result.structuredContent;
    if (typeof page !== "string") return unavailable(view, "no authorized text from read");
    // Hooks may expand even a small authorized read beyond Bash's script budget.
    const maxBytes = 1024 * 1024;
    if (Buffer.byteLength(page) > maxBytes) {
      const bytes = Buffer.from(page);
      let end = maxBytes;
      while ((bytes[end] & 0xc0) === 0x80) end--;
      return {
        ...view,
        output: bytes.toString("utf8", 0, end),
        output_notice: "Range incomplete: output byte limit",
      };
    }
    return spillPage(view, page, result.details, to === undefined ? undefined : to - from + 1);
  } catch {
    return unavailable(view, "session read failed");
  }
}

/** Only take log text from the post-hook page. Pi's details can contain a raw, unfiltered copy. */
function spillPage(
  view: View,
  page: string,
  details: { truncation?: { firstLineExceedsLimit?: boolean; truncated?: boolean } } | undefined,
  limit?: number,
): View {
  if (details?.truncation?.firstLineExceedsLimit)
    return unavailable(view, "first line exceeds read limit");
  if (details?.truncation?.truncated) {
    const output = page.replace(/\n\n\[Showing lines [^\n]+\. Use offset=\d+ to continue\.\]$/, "");
    return { ...view, output, output_notice: "Range incomplete: session read limit" };
  }
  if (limit === undefined) return { ...view, output: page };
  // Only a limited read can append a continuation after exactly the requested lines.
  const rows = page.split("\n");
  if (
    rows.length === limit + 2 &&
    rows[limit] === "" &&
    /^\[\d+ more lines in file\. Use offset=\d+ to continue\.\]$/.test(rows[limit + 1])
  ) {
    return { ...view, output: rows.slice(0, limit).join("\n") };
  }
  if (rows.length > limit) return unavailable(view, "unexpected read response");
  return {
    ...view,
    output: page,
    ...(rows.length < limit && { output_notice: "Range incomplete: end of file" }),
  };
}

/** Never count Pi's omission marker or the disconnected prefix as part of the tail. */
function selectTail(view: View, last: number): View {
  if (!last) return { ...view, output: "" };
  const suffix =
    view.truncated && !view.firstLine
      ? (view.output.split(/(?:^|\n\n)\[\.\.\. \d+ bytes omitted \.\.\.\]\n\n/).at(-1) ?? "")
      : view.output;
  const rows = suffix.split("\n");
  if (rows.at(-1) === "") rows.pop();
  const incomplete = view.truncated && last >= rows.length;
  return {
    ...view,
    output: rows.slice(-last).join("\n"),
    ...(incomplete && { output_notice: "Range incomplete: only the retained tail is available" }),
  };
}

/** A trailing newline terminates the last line rather than starting an empty one. */
export function selectLines(view: View, lines?: Lines): View {
  if (!lines) return isLive(view) ? selectTail(view, 20) : view;
  if ("last" in lines) return selectTail(view, lines.last);
  const first = view.firstLine ?? (view.truncated ? undefined : 1);
  if (!first || lines.from < first) return unavailable(view, "outside live snapshot");
  const start = lines.from - first;
  const end = lines.to === undefined ? undefined : lines.to - first + 1;
  const rows = view.output.split("\n");
  if (rows.at(-1) === "") rows.pop();
  if (start >= rows.length) return unavailable(view, "start beyond available output");
  const selected = rows.slice(start, end);
  const incomplete = end !== undefined && end > rows.length;
  return {
    ...view,
    output: selected.join("\n"),
    ...(incomplete && { output_notice: "Range incomplete: end beyond available output" }),
  };
}
