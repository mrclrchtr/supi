// Live activation of registered tools in the current Pi session, with the reason SuPi gave.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  resolveSupiConfigValueScope,
  type SupiConfigOptions,
  type SupiConfigValueScope,
} from "./config/config.ts";
import type { SupiProjectTrust } from "./config/project-trust.ts";
import { createRegistry } from "./registry-utils.ts";

/** The SuPi config key that gates a tool, with what is needed to find its scope. */
export interface ToolActivationSetting extends SupiConfigOptions {
  /** SuPi config section, such as `debug`. */
  section: string;
  /** Key within the section, such as `tuiRenderTool`. */
  key: string;
  /** Session working directory whose project config applies. */
  cwd: string;
  /** Trust of the project; a project value that does not apply under it is skipped. */
  trust: SupiProjectTrust;
}

/** Why one owner wants a tool on or off. */
export interface ToolActivationCause {
  /** Package that gates the tool, such as `supi-debug`. */
  owner: string;
  /** The setting behind the decision; omitted when the owner needs the tool unconditionally. */
  setting?: ToolActivationSetting;
}

/** One recorded cause, with the setting named `section.key` and the scope that supplied it. */
export interface RecordedToolActivationCause {
  owner: string;
  setting: string | null;
  scope: SupiConfigValueScope | null;
}

/** The last activation decision SuPi made for a tool, and why. */
export interface ToolActivationRecord {
  active: boolean;
  causes: RecordedToolActivationCause[];
}

const activations = createRegistry<ToolActivationRecord>("tool-activation-registry");

function recordCause(cause: ToolActivationCause): RecordedToolActivationCause {
  const { owner, setting } = cause;
  if (!setting) return { owner, setting: null, scope: null };
  return {
    owner,
    setting: `${setting.section}.${setting.key}`,
    scope: resolveSupiConfigValueScope(setting.section, setting.key, setting.cwd, setting),
  };
}

/**
 * Add `names` to, or remove them from, the session's active tools. Added names keep
 * their order after the existing active tools. Calls `pi.setActiveTools()` only when
 * the active set changes, so repeated syncs are cheap and do not churn the prompt.
 *
 * With `cause`, records the decision for each name so `context_report` can say which
 * setting and scope turned the tool on. The record is process-wide and keyed by tool
 * name: the last decision wins.
 */
export function setToolsActive(
  pi: Pick<ExtensionAPI, "getActiveTools" | "setActiveTools">,
  names: readonly string[],
  active: boolean,
  cause?: ToolActivationCause | readonly ToolActivationCause[],
): void {
  if (cause) {
    const causes = (Array.isArray(cause) ? cause : [cause]) as readonly ToolActivationCause[];
    const record: ToolActivationRecord = { active, causes: causes.map(recordCause) };
    for (const name of names) activations.register(name, record);
  }
  const current = pi.getActiveTools();
  const next = active
    ? [...new Set([...current, ...names])]
    : current.filter((name) => !names.includes(name));
  if (next.length !== current.length) pi.setActiveTools(next);
}

/** The last recorded activation decision for a tool, if SuPi gates it. */
export function getToolActivation(name: string): ToolActivationRecord | undefined {
  return activations.get(name);
}

/** Clear all recorded activation decisions (for tests). */
export function clearToolActivations(): void {
  activations.clear();
}
