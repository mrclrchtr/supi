import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, Text } from "@earendil-works/pi-tui";
import type { View } from "../session.ts";

/** Durable transcript facts only. Expanded rows show the post-hook text. */
export type ProcessDetails =
  | { count: number }
  | {
      processId: string;
      status: View["status"];
      exit_code?: number;
      timeout?: number;
      truncated?: boolean;
    };

function compact(value: unknown, length: number) {
  return typeof value === "string"
    ? stripTerminalSequences(value.slice(0, length)).replace(/\p{Cc}/gu, " ")
    : "";
}

function summary(details?: ProcessDetails) {
  if (!details || typeof details !== "object") return "";
  if ("count" in details)
    return typeof details.count === "number" ? `Processes: ${details.count}` : "";
  const id = compact(details.processId, 8);
  const status = compact(details.status, 20);
  if (!id || !status) return "";
  const code = typeof details.exit_code === "number" ? ` · exit ${details.exit_code}` : "";
  const timeout = typeof details.timeout === "number" ? ` · ${details.timeout}s` : "";
  return `${id} ${status}${code}${timeout}${details.truncated ? " · truncated" : ""}`;
}

function expandedBody(content: { type: string; text?: string }[]) {
  const body = content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
  if (!body) return "";
  return `\n${stripTerminalSequences(body.slice(0, 51200))}${body.length > 51200 ? "\n…" : ""}`;
}

/** Keep commands and log bodies out of compact transcript rows. */
export function processRenderers(
  name: string,
): Pick<ToolDefinition, "renderCall" | "renderResult"> {
  return {
    renderCall(input, theme) {
      const args = input as { processId?: unknown; label?: unknown; wait?: boolean };
      const target = compact(args?.processId, 8) || compact(args?.label, 48);
      return new Text(
        theme.fg("toolTitle", name) + (target ? ` ${target}` : "") + (args?.wait ? " · wait" : ""),
        0,
        0,
      );
    },
    renderResult(result, { expanded, isPartial }, theme, context) {
      const details = result.details as ProcessDetails | undefined;
      const facts = summary(details);
      const canceled =
        facts &&
        details &&
        typeof details === "object" &&
        "status" in details &&
        details.status === "canceled";
      const showError = context.isError && !canceled;
      const state = showError ? "Error" : isPartial ? "Live" : "";
      const title = [state, facts].filter(Boolean).join(" · ") || "Done";
      const color = showError ? "error" : isPartial ? "warning" : "muted";
      return new Text(
        theme.fg(color, title) + (expanded ? expandedBody(result.content) : ""),
        0,
        0,
      );
    },
  };
}
