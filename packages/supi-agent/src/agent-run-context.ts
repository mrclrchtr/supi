import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { AgentRunContext } from "@mrclrchtr/supi-agent-runtime/api";
import { cloneAgentRunContext } from "@mrclrchtr/supi-agent-runtime/api";

/** Native child entries an Agent Run added to its restored context, and its final leaf. */
export interface AgentRunContextDelta {
  readonly entries: readonly SessionEntry[];
  readonly leafId: string | null;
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
