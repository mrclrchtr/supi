// Activity signals shared over `pi.events` for host status integrations.
//
// Pi reports every `ctx.ui.custom()` as `ui_prompt_start` / `ui_prompt_end`, also a
// loader that waits for work, not for the user. Agent Runs keep working after the
// parent turn ends, so Pi's own lifecycle does not show them either. These signals
// let a status integration, such as the Herdr integration in `supi-extras`, tell
// the two cases apart without knowing the emitting package.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Event emitted on `pi.events` before a progress UI opens. Payload: {@link ProgressUiEvent}.
 *
 * A progress UI is a `ctx.ui.custom()` screen that shows running work, such as a cancellable
 * loader. A `ui_prompt_start` that Pi emits while a progress UI is open does not mean that the
 * session waits for the user.
 */
export const PROGRESS_UI_START_EVENT = "supi:progress-ui:start";

/** Event emitted on `pi.events` after a progress UI closes. Payload: {@link ProgressUiEvent}. */
export const PROGRESS_UI_END_EVENT = "supi:progress-ui:end";

/** Payload of {@link PROGRESS_UI_START_EVENT} and {@link PROGRESS_UI_END_EVENT}. */
export interface ProgressUiEvent {
  /** Emitting package, such as `supi-agent-runtime`. */
  readonly source: string;
}

/**
 * Event emitted on `pi.events` when the number of working Agent Runs of the session changes.
 * Payload: {@link AgentRunsWorkingEvent}. The latest payload replaces earlier ones; a session
 * starts with no working Agent Runs.
 */
export const AGENT_RUNS_WORKING_EVENT = "supi:agent-runs:working";

/** Payload of {@link AGENT_RUNS_WORKING_EVENT}. */
export interface AgentRunsWorkingEvent {
  /** Emitting package, such as `supi-agent-runtime`. */
  readonly source: string;
  /**
   * Agent Runs of the session that still work on their task, foreground and background
   * together. A run whose result is ready no longer counts, even while an optional
   * retrospective still runs or it is being stopped.
   */
  readonly working: number;
}

/**
 * Show `open` as a progress UI: emit {@link PROGRESS_UI_START_EVENT} before it and
 * {@link PROGRESS_UI_END_EVENT} after it, also when it throws.
 *
 * Call it around the `ctx.ui.custom()` call itself, so that the start signal precedes Pi's
 * `ui_prompt_start`. A stale `pi` after a session replacement drops the end signal instead of
 * masking the result; listeners reset their state on `session_start` and `session_shutdown`.
 */
export async function runProgressUi<T>(
  pi: Pick<ExtensionAPI, "events">,
  source: string,
  open: () => Promise<T>,
): Promise<T> {
  const payload: ProgressUiEvent = { source };
  pi.events.emit(PROGRESS_UI_START_EVENT, payload);
  try {
    return await open();
  } finally {
    try {
      pi.events.emit(PROGRESS_UI_END_EVENT, payload);
    } catch {
      // Stale extension instance after session replacement; see JSDoc.
    }
  }
}
