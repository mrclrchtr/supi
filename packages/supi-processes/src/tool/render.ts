import type { MessageRenderer, Theme, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, Text, truncateToWidth } from "@earendil-works/pi-tui";
import type { Match } from "../matches.ts";
import type { View } from "../session.ts";

type Entry = {
  processId: string;
  status: View["status"];
  exit_code?: number;
  label?: string;
  elapsedMs?: number;
};

/** Durable transcript facts. The output itself stays in the text result. */
export type ProcessDetails =
  | { count: number; processes?: Entry[] }
  | (Entry & {
      timeout?: number;
      truncated?: boolean;
      /** Offsets into the filtered text. Never store a second copy of diagnostics or logs. */
      layout?: { length: number; diagnostic: number; output: number; lines: number };
    });

function clean(value: unknown, limit = 60) {
  if (typeof value !== "string") return "";
  const line = stripTerminalSequences(value.slice(0, limit))
    .replace(/\p{Cc}/gu, " ")
    .trim();
  return value.length > limit ? `${line}…` : line;
}

function handle(id: unknown, expanded: boolean, theme: Theme) {
  return theme.fg("dim", `#${clean(id, 64).slice(0, expanded ? 64 : 8)}`);
}

const states = {
  starting: ["warning", "◌ Starting"],
  running: ["warning", "◌ Running"],
  stopping: ["warning", "◌ Stop requested"],
  succeeded: ["success", "✓ Succeeded"],
  failed: ["error", "✗ Failed"],
  error: ["error", "✗ Error"],
  timed_out: ["error", "✗ Timed out"],
  canceled: ["muted", "Canceled"],
} as const;

function status(entry: Entry, theme: Theme, expanded: boolean, match = false) {
  const { status, exit_code, elapsedMs } = entry;
  if (!Object.hasOwn(states, status)) return theme.fg("muted", "Unknown status");
  const [tone, title] = states[status];
  const parts = [match ? theme.fg("accent", "Log match") : theme.fg(tone, title)];
  if (typeof exit_code === "number" && (expanded || exit_code !== 0))
    parts.push(theme.fg("muted", `exit ${exit_code}`));
  if (typeof elapsedMs === "number")
    parts.push(
      theme.fg("muted", elapsedMs < 1000 ? `${elapsedMs}ms` : `${+(elapsedMs / 1000).toFixed(1)}s`),
    );
  return parts.join(theme.fg("dim", " · "));
}

function entryLine(entry: Entry, theme: Theme, expanded: boolean) {
  return [
    status(entry, theme, expanded),
    handle(entry.processId, expanded, theme),
    clean(entry.label),
  ]
    .filter(Boolean)
    .join("  ");
}

/** Match notices describe a log event, not process completion. */
export const renderNotice: MessageRenderer<Entry & { matches?: Match[] }> = (
  { details, customType },
  { expanded },
  theme,
) => {
  if (!details) return new Text("Process update", 0, 0);
  const event = status(details, theme, expanded, customType === "supi-process-match");
  const label = clean(details.label);
  const id = handle(details.processId, expanded, theme);
  const lines = [`Process  ${event}  ${label}`, id];
  if (!expanded) return new Text(`Process  ${event}  ${id}  ${label}`, 0, 0);
  if (Array.isArray(details.matches)) {
    for (const match of details.matches.slice(0, 8)) {
      if (!match || ![match.rule, match.count, match.first, match.last].every(Number.isInteger))
        continue;
      const at =
        match.first === match.last ? `line ${match.first}` : `lines ${match.first}–${match.last}`;
      lines.push(`Rule ${match.rule}: ${match.count} × · ${at}`);
    }
  }
  return new Text(lines.join("\n"), 0, 0);
};

function body(text: string) {
  return (
    stripTerminalSequences(text.slice(0, 51200)).replace(/\p{Cc}/gu, (c) =>
      c === "\n" || c === "\t" ? c : " ",
    ) + (text.length > 51200 ? "\n…" : "")
  );
}

function tail(text: string) {
  return body(text)
    .trimEnd()
    .split("\n")
    .slice(-3)
    .map((line) => truncateToWidth(line, 120))
    .join("\n");
}

type Snapshot = Extract<ProcessDetails, Entry>;
type Display = { theme: Theme; expanded: boolean; text: string };

function listLines(
  details: Extract<ProcessDetails, { count: number }>,
  { expanded, theme, text }: Display,
) {
  const lines = [`${details.count} ${details.count === 1 ? "process" : "processes"}`];
  if (!Array.isArray(details.processes)) return expanded ? [...lines, body(text)] : lines;
  const entries = details.processes.slice(0, expanded ? undefined : 5);
  for (const entry of entries) if (entry?.processId) lines.push(entryLine(entry, theme, expanded));
  if (entries.length < details.count)
    lines.push(theme.fg("dim", `… ${details.count - entries.length} more`));
  return lines;
}

function outputLines(
  details: Snapshot,
  { expanded, theme, text }: Display,
  failed: boolean,
  parts: string[],
) {
  const { layout } = details;
  if (details.truncated && !expanded) parts.push(theme.fg("warning", "truncated"));
  // Content-only hooks can change the layout. Never cut the filtered text at stale offsets.
  if (!layout || layout.length !== text.length || text[layout.output - 1] !== "\n")
    return expanded ? [body(text)] : failed ? [tail(text)] : [];
  const output = text.slice(layout.output);
  parts.push(theme.fg("muted", `${layout.lines} ${layout.lines === 1 ? "line" : "lines"}`));
  const diagnostic = text.slice(layout.diagnostic, layout.output - 1).trim();
  if (expanded) return [body(diagnostic), body(output)].filter(Boolean);
  if (!failed) return [];
  return [clean(diagnostic, 120), tail(output)].filter(Boolean);
}

function snapshotLines(name: string, details: Snapshot, display: Display, error: boolean) {
  const { theme, expanded } = display;
  const parts = [status(details, theme, expanded), clean(details.label)];
  const failed = states[details.status]?.[0] === "error";
  if (error && !failed && details.status !== "canceled")
    return [theme.fg("error", "✗ Error"), expanded ? body(display.text) : tail(display.text)];
  if (name === "process_start") {
    parts.push(handle(details.processId, expanded, theme));
    const seconds = details.timeout;
    if (typeof seconds === "number")
      parts.push(theme.fg("muted", `timeout ${seconds % 60 ? `${seconds}s` : `${seconds / 60}m`}`));
  }
  if (name === "process_stop" && details.status !== "stopping") parts.push("already settled");
  const lines = name === "process_result" ? outputLines(details, display, failed, parts) : [];
  return [parts.filter(Boolean).join(theme.fg("dim", " · ")), ...lines];
}

function fallback({ expanded, theme, text }: Display, error: boolean, partial: boolean) {
  const title = error ? theme.fg("error", "✗ Error") : partial ? "Running" : "Status unavailable";
  const output = expanded ? body(text) : error ? tail(text) : "";
  return new Text([title, output].filter(Boolean).join("\n"), 0, 0);
}

/** Keep successful output folded and show the last diagnostic lines on failure. */
export function processRenderers(
  name: string,
): Pick<ToolDefinition, "renderCall" | "renderResult"> {
  const title = name
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return {
    renderCall(input, theme, context) {
      const args = input as {
        processId?: unknown;
        label?: unknown;
        wait?: boolean;
        command?: unknown;
      };
      const parts = [theme.fg("toolTitle", title), clean(args?.label)];
      if (args?.processId) parts.push(handle(args.processId, context.expanded, theme));
      if (args?.wait) parts.push(theme.fg("muted", "wait"));
      const command =
        name === "process_start" && typeof args?.command === "string" ? args.command : "";
      const preview = context.expanded ? body(command) : clean(command, 100);
      return new Text(parts.filter(Boolean).join("  ") + (preview ? `\n$ ${preview}` : ""), 0, 0);
    },
    renderResult(result, { expanded, isPartial }, theme, context) {
      const details = result.details as ProcessDetails | undefined;
      const text = result.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n");
      const display = { expanded, theme, text };
      if (!details || typeof details !== "object" || !("status" in details || "count" in details))
        return fallback(display, context.isError, isPartial);
      const lines =
        "count" in details
          ? listLines(details, display)
          : snapshotLines(name, details, display, context.isError);
      return new Text(lines.join("\n"), 0, 0);
    },
  };
}
