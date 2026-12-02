// Live activation of registered tools in the current Pi session.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Add `names` to, or remove them from, the session's active tools. Added names keep
 * their order after the existing active tools. Calls `pi.setActiveTools()` only when
 * the active set changes, so repeated syncs are cheap and do not churn the prompt.
 */
export function setToolsActive(
  pi: Pick<ExtensionAPI, "getActiveTools" | "setActiveTools">,
  names: readonly string[],
  active: boolean,
): void {
  const current = pi.getActiveTools();
  const next = active
    ? [...new Set([...current, ...names])]
    : current.filter((name) => !names.includes(name));
  if (next.length !== current.length) pi.setActiveTools(next);
}
