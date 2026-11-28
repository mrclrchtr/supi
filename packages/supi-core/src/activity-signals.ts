// Activity signals shared over `pi.events` for host status integrations.
//
// Pi reports every `ctx.ui.custom()` as `ui_prompt_start` / `ui_prompt_end`, also a
// viewer the user opened or a loader that waits for work, not for the user. Agent Runs
// keep working after the parent turn ends, so Pi's own lifecycle does not show them
// either. These signals let a status integration, such as the Herdr integration in
// `supi-extras`, report both without knowing the emitting package.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Event emitted on `pi.events` when a `ctx.ui.custom()` screen starts waiting for the user.
 * Payload: {@link WaitingUiEvent}. Each start is followed by one {@link WAITING_UI_END_EVENT}.
 *
 * Emit it for screens that pass `blocked` to `ctx.ui.custom()`, such as a question form.
 * Status integrations treat other custom screens, such as viewers and loaders, as not waiting.
 */
export const WAITING_UI_START_EVENT = "supi:waiting-ui:start";

/** Event emitted on `pi.events` when a waiting screen closes. Payload: {@link WaitingUiEvent}. */
export const WAITING_UI_END_EVENT = "supi:waiting-ui:end";

/** Payload of {@link WAITING_UI_START_EVENT} and {@link WAITING_UI_END_EVENT}. */
export interface WaitingUiEvent {
  /** Emitting package, such as `supi-ask-user`. */
  readonly source: string;
  /** Short description of what the user is asked for, such as `Review improved request`. */
  readonly label?: string;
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
 * Show `open` as a screen that waits for the user: emit {@link WAITING_UI_START_EVENT} before it
 * and {@link WAITING_UI_END_EVENT} after it, also when it throws.
 *
 * A stale `pi` after a session replacement drops the end signal instead of masking the result;
 * listeners reset their state on `session_start` and `session_shutdown`.
 */
export async function runWaitingUi<T>(
  pi: Pick<ExtensionAPI, "events">,
  event: WaitingUiEvent,
  open: () => Promise<T>,
): Promise<T> {
  pi.events.emit(WAITING_UI_START_EVENT, event);
  try {
    return await open();
  } finally {
    try {
      pi.events.emit(WAITING_UI_END_EVENT, event);
    } catch {
      // Stale extension instance after session replacement; see JSDoc.
    }
  }
}
