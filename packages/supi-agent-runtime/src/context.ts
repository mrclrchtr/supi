import type { AgentSession, SessionEntry } from "@earendil-works/pi-coding-agent";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { cloneAndValidateContext } from "./context-validation.ts";
import type { AgentRunContext } from "./types.ts";

/** Native child entries an Agent Run added to its restored context, and its final leaf. */
export interface AgentRunContextDelta {
  readonly entries: readonly SessionEntry[];
  readonly leafId: string | null;
}

/** Copy and validate restored session data before the runtime starts setup. */
export function cloneAgentRunContext(value: AgentRunContext): AgentRunContext {
  return cloneAndValidateContext(value);
}

/**
 * Return the entries of a captured context that its restored base did not contain, so a saved
 * checkpoint never repeats earlier history. Undefined when nothing was captured, nothing was
 * added, or the captured data is invalid.
 */
export function contextDelta(
  context: AgentRunContext | undefined,
  base: AgentRunContext | undefined,
): AgentRunContextDelta | undefined {
  if (!context) return undefined;
  try {
    const captured = cloneAgentRunContext(context);
    const inheritedIds = new Set(base?.entries.map((entry) => entry.id) ?? []);
    const entries = captured.entries.filter((entry) => !inheritedIds.has(entry.id));
    return entries.length === 0 ? undefined : { entries, leafId: captured.leafId };
  } catch {
    return undefined;
  }
}

/** Rebuild the validated context after a saved delta; throws when the result is invalid. */
export function extendContext(
  base: AgentRunContext | undefined,
  delta: AgentRunContextDelta,
): AgentRunContext {
  return cloneAgentRunContext({
    entries: [...(base?.entries ?? []), ...delta.entries],
    leafId: delta.leafId,
  });
}

/** Create an in-memory Pi manager with the selected restored branch. */
export function createAgentRunSessionManager(
  cwd: string,
  context?: AgentRunContext,
): SessionManager {
  if (!context) return SessionManager.inMemory(cwd);
  const manager = SessionManager.inMemory(cwd, undefined, [...context.entries]);
  if (context.leafId === null) manager.resetLeaf();
  else manager.branch(context.leafId);
  return manager;
}

/** Capture a detached copy of the owned session's native history. */
export function captureAgentRunContext(session: AgentSession): AgentRunContext | undefined {
  try {
    return cloneAgentRunContext({
      entries: session.sessionManager.getEntries(),
      leafId: session.sessionManager.getLeafId(),
    });
  } catch {
    return undefined;
  }
}
