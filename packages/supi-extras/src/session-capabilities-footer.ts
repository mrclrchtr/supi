/**
 * Footer entry of session capabilities, for example `◈2 review Modified`.
 *
 * The same text is sent as the same-key Pi status: colored in the TUI and plain for other
 * clients such as RPC, once per distinct text.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createFooterStatus, type FooterRenderContext } from "@mrclrchtr/supi-core/footer-registry";
import {
  isSessionCapabilityProfileModified,
  type SessionCapabilityState,
} from "@mrclrchtr/supi-core/session";

const FOOTER_KEY = "supi-capabilities";
const FOOTER_ICON = "◈";

/** The footer entry of one extension instance. */
export interface CapabilityFooter {
  /** Publish to this session's UI; call {@link updateCapabilityFooter} afterwards. */
  bind(ctx: ExtensionContext): void;
  /** Remove the entry and clear the status. */
  dispose(): void;
}

interface FooterEntry {
  state: SessionCapabilityState | undefined;
  refresh(): void;
}

/** One footer entry per extension instance; module helpers reach it through their `pi`. */
const footerEntries = new WeakMap<ExtensionAPI, FooterEntry>();

/** Create the footer entry for this extension instance. */
export function createCapabilityFooter(pi: ExtensionAPI): CapabilityFooter {
  const entry: FooterEntry = { state: undefined, refresh: () => status.refresh() };
  const status = createFooterStatus({
    pi,
    key: FOOTER_KEY,
    placement: "model-start",
    render: (_frame, ctx) => (entry.state ? formatCapabilityFooter(entry.state, ctx) : ""),
  });
  footerEntries.set(pi, entry);
  return {
    bind: (ctx) => status.bind(ctx),
    dispose() {
      entry.state = undefined;
      status.dispose();
    },
  };
}

/** Show this state in the footer entry of `pi`, if it has one. */
export function updateCapabilityFooter(pi: ExtensionAPI, state: SessionCapabilityState): void {
  const entry = footerEntries.get(pi);
  if (!entry) return;
  entry.state = state;
  entry.refresh();
}

/** Format the footer text; empty while the session has no changes or profile. */
function formatCapabilityFooter(
  state: SessionCapabilityState,
  ctx: FooterRenderContext | undefined,
): string {
  const count =
    state.toolDenylist.length +
    (state.toolEnabledNames?.length ?? 0) +
    state.hiddenSkillNames.length;
  const profile = state.profileSnapshot;
  if (count === 0 && !profile) return "";
  const label = profile
    ? ` ${profile.id}${isSessionCapabilityProfileModified(state) ? " Modified" : ""}`
    : "";
  const text = `${FOOTER_ICON}${count}${label}`;
  return ctx ? ctx.style("accent", text) : text;
}
