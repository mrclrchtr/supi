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

function outputNotice(view: View, live: boolean, truncated: boolean) {
  if (live) return truncated ? " [live snapshot; truncated]" : " [live snapshot]";
  const { full_output_path, full_output_error } = view;
  if (!truncated)
    return full_output_error ? ` [could not save full output: ${full_output_error}]` : "";
  return full_output_path
    ? ` [truncated; full output: ${full_output_path}]`
    : ` [truncated; full output unavailable: ${full_output_error ?? "no Bash spill"}]`;
}

/** Put the outcome before the log even for empty output. */
export function processResult(view: View) {
  const outcome =
    "exit_code" in view
      ? ` exit_code=${view.exit_code}`
      : "reason" in view
        ? ` ${view.reason}`
        : "";
  const live =
    view.status === "starting" || view.status === "running" || view.status === "stopping";
  const preview = truncateTail(view.output);
  const structuredContent = live
    ? { ...view, output: preview.content, ...(preview.truncated && { truncated: true }) }
    : preview.truncated
      ? withSpill(view)
      : { ...view };
  const notice = outputNotice(structuredContent, live, preview.truncated || !!view.truncated);
  const text = `${view.processId} ${view.status}${outcome}${notice}\n${preview.content}`;
  return {
    content: [{ type: "text" as const, text }],
    structuredContent,
    details: undefined,
    isError: "reason" in view || view.status === "failed",
  };
}
