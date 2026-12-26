import { truncateHead, truncateTail } from "@earendil-works/pi-coding-agent";
import { isLive, type View } from "../../session.ts";
import type { ProcessDetails } from "../render.ts";

function outputNotice(view: View, live: boolean, truncated: boolean) {
  const { full_output_path, full_output_error } = view;
  if (live) {
    const file = full_output_path ? `; full output: ${full_output_path}` : "";
    const error = full_output_error ? `; could not save full output: ${full_output_error}` : "";
    return ` [live snapshot${truncated ? "; truncated" : ""}${file}${error}]`;
  }
  if (!truncated)
    return full_output_error ? ` [could not save full output: ${full_output_error}]` : "";
  return full_output_path
    ? ` [truncated; full output: ${full_output_path}]`
    : ` [truncated; full output unavailable: ${full_output_error ?? "no Bash spill"}]`;
}

/** Put the outcome before the log even for empty output. */
export function processResult(
  view: View,
  direction: "head" | "tail",
  presentation: { label: string; elapsedMs: number },
) {
  const live = isLive(view);
  const exit = "exit_code" in view ? ` exit_code=${view.exit_code}` : "";
  const reason = "reason" in view ? ` ${view.reason}` : "";
  const preview = direction === "head" ? truncateHead(view.output) : truncateTail(view.output);
  const { firstLine: _firstLine, ...structuredContent } = view;
  const notice = outputNotice(structuredContent, live, preview.truncated || !!view.truncated);
  const diagnostic = preview.firstLineExceedsLimit
    ? " [first requested line exceeds display limit]"
    : view.output_notice
      ? ` [${view.output_notice}]`
      : "";
  const prefix = `${view.processId} ${view.status}${exit}`;
  const header = `${prefix}${reason}${notice}${diagnostic}\n`;
  const text = header + preview.content;
  return {
    content: [{ type: "text" as const, text }],
    structuredContent,
    details: {
      ...presentation,
      layout: {
        length: text.length,
        diagnostic: prefix.length,
        output: header.length,
        lines: preview.content ? preview.content.replace(/\n$/, "").split("\n").length : 0,
      },
      processId: view.processId,
      status: view.status,
      ...("exit_code" in view && { exit_code: view.exit_code }),
      truncated: preview.truncated || !!view.truncated,
    } satisfies ProcessDetails,
    isError: "reason" in view || view.status === "failed",
  };
}
