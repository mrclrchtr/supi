import { truncateTail } from "@earendil-works/pi-coding-agent";
import { writeSpillFile } from "@mrclrchtr/supi-core/spill";
import type { View } from "../../session.ts";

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

/** Put the outcome before the log even for empty output. */
export function processResult(view: View) {
  const outcome =
    "exit_code" in view
      ? ` exit_code=${view.exit_code}`
      : "reason" in view
        ? ` ${view.reason}`
        : "";
  const live = view.status === "starting" || view.status === "running";
  const preview = truncateTail(view.output);
  const structuredContent = live
    ? { ...view, output: preview.content, ...(preview.truncated && { truncated: true }) }
    : preview.truncated
      ? withSpill(view)
      : { ...view };
  let notice = live ? " [live snapshot]" : "";
  if (preview.truncated || view.truncated || view.full_output_error) {
    const { full_output_path, full_output_error } = structuredContent;
    notice = full_output_path
      ? ` [truncated; full output: ${full_output_path}]`
      : ` [truncated; full output unavailable: ${full_output_error ?? "no Bash spill"}]`;
  }
  const text = `${view.processId} ${view.status}${outcome}${notice}\n${preview.content}`;
  return {
    content: [{ type: "text" as const, text }],
    structuredContent,
    details: undefined,
    isError: view.status === "error" || view.status === "failed",
  };
}
