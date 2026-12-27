import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { CallGroup, NestedCall } from "./codemode-compact.ts";
import type { BatchHistory, CommandStatus } from "./tool/bash_batch/status.ts";

// ---- call line ----

/** Only a leading comment is a safe description of the script. */
export function scriptPurpose(code: string): string | undefined {
  const first = code
    .split(/\r?\n/)
    .find((line) => line.trim() && !line.trim().startsWith("// @options"));
  return first ? commentText(first) : undefined;
}

/** Text of a `//`, `/*`, or `/**` comment line without its markers; undefined for code. */
function commentText(line: string): string | undefined {
  const match = /^\s*(?:\/\/+|\/\*+)\s*(.*?)\s*(?:\*+\/)?\s*$/.exec(line);
  return match?.[1] || undefined;
}

/** Preserve the status suffix even when the description or command is long. */
export function rightAlign(label: string, status: string, width: number): string {
  const available = width - visibleWidth(status) - 1;
  if (available < 1) return status;
  const left = truncateToWidth(label, available, "…");
  return left + " ".repeat(Math.max(1, available - visibleWidth(left) + 1)) + status;
}

// ---- status line ----

/** `5 calls · 1 failed · $0.004`, without the elapsed time. */
function callSummary(calls: NestedCall[]): string[] {
  if (calls.length === 0) return [];
  const parts = [`${calls.length} ${calls.length === 1 ? "call" : "calls"}`];
  const failed = calls.filter((call) => call.status === "error").length;
  const cancelled = calls.filter((call) => call.status === "cancelled").length;
  if (failed) parts.push(`${failed} failed`);
  if (cancelled) parts.push(`${cancelled} cancelled`);
  const cost = calls.reduce((sum, call) => sum + (call.cost ?? 0), 0);
  if (cost > 0) parts.push(`$${cost >= 0.01 ? cost.toFixed(2) : cost.toPrecision(2)}`);
  return parts;
}

/** Prefer outcome and elapsed time over counts and cost on narrow screens. */
export function statusLine(
  params: {
    history: BatchHistory;
    calls: NestedCall[];
    partial: boolean;
    isError: boolean;
    elapsed: string;
  },
  theme: Theme,
  budget: number,
): string {
  const { calls, partial, isError, elapsed } = params;
  const troubled = calls.some(
    (call) =>
      call.status === "error" ||
      call.status === "cancelled" ||
      (call.name === "bash_batch" &&
        call.id &&
        params.history.get(call.id)?.outcomes.some((status) => status !== 0)),
  );
  const [color, icon, word]: [ThemeColor, string, string] = partial
    ? ["warning", "…", "Running"]
    : isError
      ? ["error", "✗", "Failed"]
      : troubled
        ? ["warning", "⚠", ""]
        : ["success", "✓", ""];
  const parts = [elapsed, ...callSummary(calls)].filter(Boolean);
  const label =
    word && visibleWidth(`${icon} ${word} · ${elapsed}`) <= budget ? `${icon} ${word}` : icon;
  while (parts.length) {
    const rest = (label === icon ? " " : " · ") + parts.join(" · ");
    if (visibleWidth(label + rest) <= budget) return theme.fg(color, label) + theme.fg("dim", rest);
    parts.pop();
  }
  return theme.fg(color, label);
}

function failureLabel(status: CommandStatus): string {
  if (typeof status === "number") return `exit ${status}`;
  return status === "other" || status === "no_exit_code" ? "failed" : status;
}

/** Shorter nested calls omit their duration to keep rows calm. */
const MIN_SHOWN_CALL_MS = 100;
const STATUS_ICON: Record<CallGroup["status"], [ThemeColor, string]> = {
  running: ["warning", "…"],
  ok: ["success", "✓"],
  error: ["error", "✗"],
  cancelled: ["muted", "⊘"],
};

/** Use milliseconds for brief calls and tenths of a second otherwise. */
export function formatDuration(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/** Align nested tools and adapt batch labels to the available space. */
export function groupRow(group: CallGroup, theme: Theme, column: number, width: number): string {
  const [color, icon] =
    group.failedCommands && group.status === "ok"
      ? ["warning" as const, "⚠"]
      : STATUS_ICON[group.status];
  const count = group.count > 1 ? theme.fg("dim", ` ×${group.count}`) : "";
  const duration =
    group.durationMs === undefined || group.durationMs < MIN_SHOWN_CALL_MS
      ? ""
      : theme.fg("dim", ` ${formatDuration(group.durationMs)}`);
  const { name, detail } = batchSummary(group, width);
  const row = `  ${theme.fg(color, icon)} ${theme.fg("toolTitle", name)}${" ".repeat(Math.max(1, column - visibleWidth(name) + 1))}${theme.fg("muted", detail)}${count}${duration}`;
  return group.error ? `${row} ${theme.fg("error", group.error)}` : row;
}

/** Preserve the failure count before the full batch name or command count. */
function batchSummary(group: CallGroup, width: number) {
  const { name, detail, commands, failedCommands } = group;
  if (name !== "bash_batch" || !commands || 5 + name.length + detail.length <= width) return group;
  const short = failedCommands
    ? `${failedCommands} failed`
    : `${commands.length} cmd${commands.length === 1 ? "" : "s"}`;
  return { name: 5 + name.length + short.length <= width ? name : "batch", detail: short };
}

/** Fit batch children into the remaining call rows without hiding late failures. */
export function commandRows(
  { commands, outcomes }: CallGroup,
  budget: number,
  theme: Theme,
  width: number,
): string[] {
  if (!commands || !budget) return [];
  const items = commands.map((command, index) => {
    const status = outcomes?.[index];
    return { command, status, failed: status !== undefined && status !== 0, index };
  });
  const clipped = items.length > budget;
  const failures = items.filter((item) => item.failed).length;
  const limit = clipped ? (failures >= budget ? budget : budget - 1) : items.length;
  // Select failures first, but retain input order among the chosen commands.
  const selected = items
    .sort((a, b) => Number(b.failed) - Number(a.failed))
    .slice(0, limit)
    .sort((a, b) => a.index - b.index);
  const more = clipped && limit < budget;
  const rows = selected.map(({ command, status, failed }, index) => {
    const branch = !more && index === selected.length - 1 ? "└" : "├";
    const prefix = `    ${theme.fg("dim", clipped && !more && index === selected.length - 1 ? `├ … ${items.length - limit} more ·` : branch)} `;
    const label = theme.fg("muted", command);
    if (status === undefined) return prefix + label;
    if (!failed) return `${prefix + theme.fg("success", "✓")} ${label}`;
    const cancelled = status === "aborted" || status === "rejected";
    const icon = cancelled ? theme.fg("warning", "⊘") : theme.fg("error", "✗");
    const reason = failureLabel(status);
    return rightAlign(
      `${prefix + icon} ${label}`,
      theme.fg(cancelled ? "warning" : "error", reason),
      width,
    );
  });
  if (more) rows.push(theme.fg("dim", `    └ … ${items.length - limit} more`));
  return rows;
}
