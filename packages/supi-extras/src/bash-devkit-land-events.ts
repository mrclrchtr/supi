import { stripVTControlCharacters } from "node:util";

type Event = Record<string, unknown>;
interface Snapshot {
  current: string;
  outcome?: string;
  reason?: string;
  failureTitle?: string;
  commit?: string;
  unknown?: boolean;
  history: {
    tone: "muted" | "warning" | "error" | "toolOutput";
    text: string;
    phases?: string[];
    attempt?: number;
  }[];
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

function diagnostics(history: Snapshot["history"], event: Event) {
  if (event.mainMoved === true)
    history.push({ tone: "warning", text: "main moved. Check status before retrying." });
  for (const key of ["log", "report"]) {
    const path = event[key];
    if (typeof path === "string")
      history.push({
        tone: "muted",
        text: `${key} (relative to Git common directory): ${plain(path)}`,
      });
  }
}

/** Move only the last occurrence into the failure heading, preserving earlier attempts. */
function moveFailedPhaseToTitle({ history }: Snapshot, phase: string, heading: string) {
  const title = `${heading} · ${phase}`;
  let index = history.length - 1;
  while (index >= 0 && !history[index].phases) index--;
  const row = history[index];
  if (row?.phases?.at(-1) !== phase) return title;
  row.phases.pop();
  if (row.phases.length) return title;
  history.splice(index, 1);
  return row.attempt ? `${title} · Attempt ${row.attempt}` : title;
}

function applyFailure(state: Snapshot, event: Event) {
  const { code, message, phase } = event;
  if (!identifier(code) || !identifier(phase) || typeof message !== "string") return false;
  const updated = code === "landed";
  state.reason = updated ? "main updated · finalization failed" : code;
  state.failureTitle = moveFailedPhaseToTitle(state, phase, updated ? state.reason : "Land failed");
  state.history.push({
    tone: "error",
    text: updated ? plain(message) : `${code}\n${plain(message)}`,
  });
  if (!phases.has(phase)) state.unknown = true;
  diagnostics(state.history, event);
  return true;
}

function applyResult(state: Snapshot, event: Event) {
  const { outcome, commit } = event;
  if (outcome === "failed") {
    if (!applyFailure(state, event)) return false;
  } else if (outcome === "landed") {
    if (typeof commit !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) return false;
    state.commit = commit;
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
      state.history.push({ tone: "warning", text: `Warning: ${code} · ${plain(message)}` });
      return true;
    case "log":
      if ((stream !== "stdout" && stream !== "stderr") || typeof text !== "string") return false;
      if (state.logs) state.logs[stream] += text;
      return true;
    default:
      return recordProgress(state, event);
  }
}

function recordProgress(state: Snapshot, event: Event) {
  const label = progressLabel(event);
  if (label === undefined) return false;
  if (!label) {
    state.unknown = true;
    return true;
  }
  state.current = label;
  if (event.type === "phase" && identifier(event.phase)) {
    const attempt = positive(event.attempt) ? event.attempt : undefined;
    const last = state.history.at(-1);
    if (last?.phases && last.attempt === attempt) last.phases.push(event.phase);
    else
      state.history.push({
        tone: "muted",
        text: attempt ? `Attempt ${attempt}` : "",
        phases: [event.phase],
        attempt,
      });
  } else {
    state.history.push({ tone: "warning", text: label });
  }
  return true;
}

function appendLogs(history: Snapshot["history"], logs: Snapshot["logs"]) {
  // Chunks can split terminal escapes. Join per stream before sanitizing and quoting.
  for (const [stream, value] of Object.entries(logs ?? {})) {
    if (!value) continue;
    history.push({ tone: "muted", text: `\n${stream} (check output)` });
    history.push({ tone: "toolOutput", text: plain(value).replace(/^/gm, "│ ") });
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

function needsRaw(state: Snapshot, valid: boolean, partial: boolean, error: boolean) {
  return !valid || !!state.unknown || (!partial && !state.outcome) || (error && !state.reason);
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
  // Pi appends the shell exit status outside the JSONL stream on failure.
  const exit = context.isError ? /\n\n(Command exited with code \d+)$/.exec(output) : undefined;
  const valid = parseSnapshot(state, exit ? output.slice(0, exit.index) : output) && !truncated;
  const { history, logs, outcome, reason } = state;
  const failed = context.isError || !!reason;
  let label = state.current;
  if (!context.isPartial) {
    label = valid && outcome ? outcome : "unconfirmed";
    if (failed) label = failureLabel(state, output);
    if (exit) history.push({ tone: "muted", text: exit[1] });
  }
  if (truncated)
    history.push({ tone: "warning", text: "Output truncated; earlier events may be missing." });
  appendLogs(history, logs);
  return {
    label,
    failed,
    landed: !context.isPartial && !failed && valid && outcome === "landed",
    commit: state.commit,
    failureTitle: state.failureTitle,
    raw: needsRaw(state, valid, context.isPartial, context.isError),
    history,
  };
}
