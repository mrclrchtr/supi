import { clipUtf16Prefix, writeSpillFile } from "@mrclrchtr/supi-core/spill";
import type { Batch } from "./structured.ts";

/** One successful wrapper result even if individual commands failed. */
export function batchToolResult(batch: Batch) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(batch) }],
    structuredContent: batch,
    details: undefined,
  };
}

/** Pi appends these statuses after potentially private output. Never return the raw error. */
function failure(message: string) {
  if (
    /^Invalid timeout: (?:must be a finite number of seconds|maximum is \d+(?:\.\d+)? seconds)$/.test(
      message,
    )
  ) {
    return { status: "rejected" } as const;
  }
  const status = message.trimEnd().split("\n").at(-1) ?? "";
  let reason: Extract<Batch["results"][number], { status: "failed" }>["reason"] = "other";
  if (status === "Command aborted" || status === "Operation aborted") reason = "aborted";
  else if (status === "Command terminated without an exit code") reason = "no_exit_code";
  else if (
    /^Command timed out after [\d.e+-]+ seconds(?:\. The shell exited with code .*)?$/.test(status)
  )
    reason = "timeout";
  return { status: "failed" as const, reason };
}

/** Preserve native Bash references. Never relabel a truncated fragment as a complete file. */
function fullOutput(data: Record<string, unknown>, output: string, clipped: boolean) {
  if (typeof data.full_output_path === "string") return { full_output_path: data.full_output_path };
  if (typeof data.full_output_error === "string")
    return { full_output_error: data.full_output_error };
  if (!clipped || data.truncated) return {};
  try {
    return {
      full_output_path: writeSpillFile({
        owner: "bash-batch",
        name: "output.txt",
        content: output,
      }),
    };
  } catch {
    return { full_output_error: "Could not save full Bash output." };
  }
}

/** Nonzero exits also set isError in Pi, so structured exit data takes precedence. */
export function commandResult(
  data: Record<string, unknown> | undefined,
  message: string,
  fullLimit?: number,
) {
  if (typeof data?.exit_code !== "number" || !Number.isSafeInteger(data.exit_code))
    return failure(message);
  const output = typeof data.output === "string" ? data.output : "";
  const limit = fullLimit ?? (data.exit_code === 0 ? 500 : 2000);
  const clipped = output.length > limit;
  const prefix = clipUtf16Prefix(output, limit);
  // A V8 sliced string can otherwise keep the entire Bash output alive.
  const preview =
    clipped && fullLimit !== undefined
      ? Buffer.from(prefix, "utf16le").toString("utf16le")
      : prefix;
  const recovery = fullOutput(data, output, clipped);
  const metadata = recovery.full_output_path ?? recovery.full_output_error ?? "";
  return {
    status: "executed" as const,
    exit_code: data.exit_code,
    ...(output && { output: preview }),
    ...(clipped && { clipped: true as const }),
    ...(typeof data.truncated === "boolean" && { truncated: data.truncated }),
    ...(typeof data.wall_time_seconds === "number" && {
      wall_time_seconds: data.wall_time_seconds,
    }),
    ...(fullLimit !== undefined && metadata.length > 4096
      ? { full_output_error: "Bash recovery metadata exceeds 4096 UTF-16 code units." }
      : recovery),
  };
}
