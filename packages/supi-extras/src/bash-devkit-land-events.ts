import { stripVTControlCharacters } from "node:util";

type Event = Record<string, unknown>;
interface Snapshot {
  current: string;
  outcome?: string;
  reason?: string;
  history: string[];
  logs?: { stdout: string; stderr: string };
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9-]*$/.test(value);
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function plain(text: string) {
  return stripVTControlCharacters(text).replace(/(?!\n)\p{Cc}/gu, " ");
}

function parseRecord(line: string): Event | undefined {
  try {
    const event = JSON.parse(line);
    if (event?.v === 1 && typeof event.type === "string" && event.type) return event;
  } catch {
    // A clipped snapshot or a Bash diagnostic need not be JSON.
  }
  return undefined;
}

const phases = new Set([
  "preflight",
  "lock",
  "validate",
  "rebase",
  "revert-guard",
  "pre-commit",
  "check",
  "post-check",
  "fast-forward",
]);

function phaseLabel(phase: unknown, attempt: unknown) {
  if (!identifier(phase) || (attempt !== undefined && !positive(attempt))) return;
  if (!phases.has(phase)) return "";
  return attempt === undefined ? phase : `${phase} · attempt ${attempt}`;
}

/** Ignore unfamiliar v1 progress (empty label); reject malformed records (undefined). */
function progressLabel({ type, phase, attempt, resource, position, total }: Event) {
  switch (type) {
    case "phase":
      return phaseLabel(phase, attempt);
    case "wait":
      if (!identifier(resource)) return;
      return resource === "land-lock" ? "waiting for lock" : "";
    case "queue":
      if (positive(position) && positive(total) && position <= total)
        return `waiting for lock (${position}/${total})`;
      return;
    case "retry":
      if (positive(attempt)) return `retry · attempt ${attempt}`;
      return;
    default:
      return ""; // Unknown v1 events do not change progress.
  }
}

function diagnostics(history: string[], event: Event) {
  if (event.mainMoved === true) history.push("main moved. Check status before retrying.");
  for (const key of ["log", "report"]) {
    const path = event[key];
    if (typeof path === "string")
      history.push(`${key} (relative to Git common directory): ${plain(path)}`);
  }
}

function applyResult(state: Snapshot, event: Event) {
  const { outcome, commit, code, message, phase } = event;
  if (outcome === "failed") {
    if (!identifier(code) || !identifier(phase) || typeof message !== "string") return false;
    state.reason = code === "landed" ? "main updated · finalization failed" : code;
    state.history.push(`Failed during ${phase}: ${code} · ${plain(message)}`);
    diagnostics(state.history, event);
  } else if (outcome === "landed") {
    if (typeof commit !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) return false;
  } else if (outcome !== "planned" && outcome !== "dry-run") return false;
  state.outcome = outcome;
  return true;
}

function consume(state: Snapshot, event: Event) {
  const { code, message, stream, text } = event;
  switch (event.type) {
    case "result":
      return applyResult(state, event);
    case "warning":
      if (!identifier(code) || typeof message !== "string") return false;
      state.history.push(`Warning: ${code} · ${plain(message)}`);
      return true;
    case "log":
      if ((stream !== "stdout" && stream !== "stderr") || typeof text !== "string") return false;
      if (state.logs) state.logs[stream] += text;
      return true;
    default: {
      const label = progressLabel(event);
      if (label) {
        state.current = label;
        state.history.push(label);
      }
      return label !== undefined;
    }
  }
}

function appendLogs(history: string[], logs: Snapshot["logs"]) {
  // Chunks can split terminal escapes. Join per stream before sanitizing and quoting.
  for (const [stream, value] of Object.entries(logs ?? {})) {
    if (value) history.push(`${stream} (check output):\n${plain(value).replace(/^/gm, "│ ")}`);
  }
}

function parseSnapshot(state: Snapshot, output: string) {
  const lines = output.split("\n");
  let valid = !lines.pop();
  for (const line of lines) {
    const event = parseRecord(line);
    if (!event || state.outcome || !consume(state, event)) valid = false;
  }
  return valid;
}

// Pi throws on timeout, so there is no structured Bash result. Match only
// its final, separated status line, never text from a decoded log record.
const bashTimeout =
  /(?:^|\n\n)Command timed out after \d+(?:\.\d+)? seconds(?:\. The shell exited[^\n]* until the timeout\.)?$/;

function failureLabel(state: Snapshot, output: string) {
  if (state.reason) return state.reason;
  if (!bashTimeout.test(output)) return "failed";
  return state.current ? `timeout · ${state.current}` : "timeout";
}

/** Pi sends bounded snapshots, not deltas. Only LF commits a Devkit record.
 * Keep useful diagnostics from incomplete snapshots but never certify a landing from one. */
export function landProgress(
  output: string,
  context: { isPartial: boolean; isError: boolean; expanded: boolean },
  truncated: boolean,
) {
  const state: Snapshot = { current: "", history: [] };
  if (context.expanded) state.logs = { stdout: "", stderr: "" };
  const valid = parseSnapshot(state, output) && !truncated;
  const { history, logs, outcome, reason } = state;
  const failed = context.isError || !!reason;
  let label = state.current;
  if (!context.isPartial) {
    label = valid && outcome ? outcome : "unconfirmed";
    if (failed) label = failureLabel(state, output);
    history.push(`Result: ${label}`);
  }
  if (truncated) history.push("Output truncated; earlier events may be missing.");
  appendLogs(history, logs);
  return {
    label,
    failed,
    landed: !context.isPartial && !failed && valid && outcome === "landed",
    history,
  };
}
