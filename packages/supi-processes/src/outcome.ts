import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import type { View } from "./session.ts";

/** Never reconstruct an exit from log text or fall back to unredacted updates after a result hook. */
export function outcome(
  processId: string,
  timeout: number,
  stopped: boolean,
  { result, isError }: Awaited<ReturnType<ExtensionToolContext["executeTool"]>>,
): View {
  const data = result.structuredContent;
  if (data && typeof data === "object" && "exit_code" in data) {
    const { exit_code, output, truncated, full_output_error, full_output_path } = data;
    if (
      typeof exit_code === "number" &&
      Number.isSafeInteger(exit_code) &&
      typeof output === "string" &&
      (exit_code !== 0 || !isError)
    ) {
      return {
        processId,
        status: exit_code === 0 ? "succeeded" : "failed",
        exit_code,
        output,
        ...(typeof truncated === "boolean" && { truncated }),
        ...(typeof full_output_error === "string" && { full_output_error }),
        ...(typeof full_output_path === "string" && { full_output_path }),
      };
    }
  }
  const text = result.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  if (isError) return bashFailure(processId, text, timeout, stopped);
  return { processId, status: "error", reason: "No reliable Bash outcome", output: text };
}

/** Pi throws a formatted preview without structured metadata. Strip its footer,
 * but never trust printed line numbers or paths, or restore a pre-hook spill. */
function failureOutput(output: string) {
  const footer =
    /\n\n\[Showing (?:lines \d+-\d+ of \d+(?: \([^)\n]+ limit\))?|last [^\n]+? of line \d+ \(line is [^)\n]+\))\. (?:Full output: [^\n]+|Could not save the full output: ([^\n]+))\]$/.exec(
      output,
    );
  if (!footer) return { output };
  return {
    output: output.slice(0, footer.index),
    truncated: true,
    ...(footer[1] && { full_output_error: footer[1] }),
  };
}

/** Pi appends a blank line and a diagnostic. Only recognize the actual deadline
 * or a confirmed abort, never infer either from ordinary command output. */
function bashFailure(processId: string, text: string, timeout: number, stopped: boolean): View {
  const separator = text.lastIndexOf("\n\n");
  const preview = failureOutput(separator < 0 ? "" : text.slice(0, separator));
  const reason = separator < 0 ? text : text.slice(separator + 2);
  const deadline = `Command timed out after ${timeout} seconds`;
  if (reason === deadline || reason.startsWith(`${deadline}. The shell exited`))
    return { processId, status: "timed_out", reason, ...preview };
  if (stopped && (reason === "Command aborted" || reason === "Operation aborted"))
    return { processId, status: "canceled", reason, ...preview };
  if ("truncated" in preview)
    return { processId, status: "error", reason: reason.slice(0, 512), ...preview };
  const last = text.trim().split("\n").at(-1);
  return {
    processId,
    status: "error",
    reason: last?.slice(0, 512) || "No reliable Bash outcome",
    output: text === last ? "" : text,
  };
}
