/**
 * Shared terminal title formatting and signaling utilities.
 *
 * Centralized place for pi title convention (π prefix), completion (✓)
 * and waiting (●) indicators, and the audible terminal bell.
 */
import path from "node:path";

/** Unicode checkmark shown when the agent finishes a turn. */
export const DONE_SYMBOL = "\u2713";
/** Unicode dot shown when waiting for user input. */
export const WAITING_SYMBOL = "\u25CF";

/** Minimal UI surface needed for title operations. */
export interface TitleTarget {
  ui: {
    setTitle?(title: string): void;
  };
}

/**
 * Format pi's canonical terminal title from session name and cwd.
 * Falls back gracefully when either is missing.
 *
 * @example
 *   formatTitle("my-session", "/home/projects/foo")  // "π - my-session - foo"
 *   formatTitle(undefined, "/home/projects/foo")      // "π - foo"
 *   formatTitle("my-session")                         // "π - my-session"
 *   formatTitle()                                     // "π"
 */
export function formatTitle(sessionName?: string, cwd?: string): string {
  const base = cwd ? path.basename(cwd) : undefined;
  if (sessionName && base) return `π - ${sessionName} - ${base}`;
  if (sessionName) return `π - ${sessionName}`;
  if (base) return `π - ${base}`;
  return "π";
}

/**
 * The agent multiplexer that runs this process's terminal, judged by its innermost layer.
 *
 * - `herdr-core`: a herdr-core terminal, as used by the Herdr desktop app. herdr-core sets
 *   `HC_TERMINAL_ID` and `TERM_PROGRAM=ghostty`; tmux in between sets its own `TERM_PROGRAM`
 *   and does not forward OSC 7501, so it does not count.
 * - `herdr-tui`: a Herdr TUI pane (`HERDR_ENV=1`). Herdr TUI sets `TERM_PROGRAM=herdr`.
 *
 * herdr-core is checked first: `HERDR_*` variables leak into it when the Herdr app or its core
 * is started from a Herdr TUI shell, and they point at a Herdr TUI pane this process is not in.
 */
export type TerminalHost = "herdr-core" | "herdr-tui";

/** Detect the {@link TerminalHost} from the environment; `undefined` outside both. */
export function detectTerminalHost(env: NodeJS.ProcessEnv = process.env): TerminalHost | undefined {
  if (env.HC_TERMINAL_ID && env.TERM_PROGRAM === "ghostty" && !env.TMUX) return "herdr-core";
  if (env.HERDR_ENV === "1") return "herdr-tui";
  return undefined;
}

/**
 * Whether a host outside Pi owns status signals for this session, so SuPi must not
 * decorate the terminal title (spinner, ✓, ●, review icons) or ring the bell.
 *
 * True in Pi's TUI mode inside any {@link TerminalHost}: Herdr TUI and the Herdr app show
 * their own status, toasts, and sounds, and strip only some title prefixes (the Herdr app's
 * agents list keeps emoji such as 📋). Callers keep writing the plain {@link formatTitle}
 * title, which the Herdr app shows as the name of an unnamed tab.
 */
export function isTerminalStatusExternal(
  mode: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return mode === "tui" && detectTerminalHost(env) !== undefined;
}

/** Sound the audible terminal bell (ASCII BEL). */
export function signalBell(): void {
  process.stdout.write("\x07");
}

/**
 * Set the terminal title to indicate the agent is waiting for user input.
 * Prefixes with ● and sounds the terminal bell.
 */
export function signalWaiting(ctx: TitleTarget, title: string): void {
  ctx.ui.setTitle?.(`${WAITING_SYMBOL}  ${title}`);
  signalBell();
}

/**
 * Set the terminal title to indicate the agent turn has completed.
 * Prefixes with ✓ and sounds the terminal bell.
 */
export function signalDone(ctx: TitleTarget, title: string): void {
  ctx.ui.setTitle?.(`${DONE_SYMBOL} ${title}`);
  signalBell();
}
