import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  defineSupiConfigSection,
  loadSupiConfig,
  type SupiProjectTrust,
} from "@mrclrchtr/supi-core/config";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";
import { ICON_MODES, type IconMode, isIconMode } from "./footer-icons.ts";

/** Config section `footer` in SuPi config files. */
export interface FooterConfig extends Record<string, unknown> {
  /** Icon set: `auto` detects from the terminal environment. */
  icons: IconMode;
  /** Show ahead/behind, file counts, and branch stashes next to the branch. */
  gitStatus: boolean;
  /** Show the Landing Status: whether the branch is Landed on the local Default Branch. */
  landingStatus: boolean;
  /** Show and link the Session Issues named in the first user message. */
  issueLink: boolean;
  /** Query and display the active Codex subscription's usage. */
  codexUsage: boolean;
}

export const FOOTER_DEFAULTS: FooterConfig = {
  icons: "auto",
  gitStatus: true,
  landingStatus: false,
  issueLink: true,
  codexUsage: false,
};

/** The `footer` section; only local display settings apply without project trust. */
export const FOOTER_CONFIG = defineSupiConfigSection({
  section: "footer",
  defaults: FOOTER_DEFAULTS,
  trustExemptKeys: ["icons", "gitStatus", "landingStatus", "issueLink"],
});

export function loadFooterConfig(cwd: string, trust: SupiProjectTrust): FooterConfig {
  const raw = loadSupiConfig(FOOTER_CONFIG, cwd, trust);
  return {
    codexUsage: raw.codexUsage === true,
    icons: isIconMode(raw.icons) ? raw.icons : FOOTER_DEFAULTS.icons,
    gitStatus: typeof raw.gitStatus === "boolean" ? raw.gitStatus : FOOTER_DEFAULTS.gitStatus,
    landingStatus:
      typeof raw.landingStatus === "boolean" ? raw.landingStatus : FOOTER_DEFAULTS.landingStatus,
    issueLink: typeof raw.issueLink === "boolean" ? raw.issueLink : FOOTER_DEFAULTS.issueLink,
  };
}

export function registerFooterSettings(pi: ExtensionAPI, afterPersist: () => void): void {
  registerSettings(
    pi,
    defineConfigSettings({
      id: "footer",
      label: "Footer",
      section: "footer",
      defaults: FOOTER_DEFAULTS,
      fields: [
        {
          kind: "boolean",
          key: "codexUsage",
          label: "Codex usage",
          description:
            "Query ChatGPT with your Pi Codex login to show subscription usage and reset time",
        },
        {
          kind: "enum",
          key: "icons",
          label: "Icons",
          values: [...ICON_MODES],
          description:
            "auto: Nerd Font on local UTF-8 terminals, Unicode over SSH, ASCII otherwise",
        },
        {
          kind: "boolean",
          key: "gitStatus",
          label: "Git status",
          description: "Show ahead/behind, staged/modified/untracked counts, and branch stashes",
        },
        {
          kind: "boolean",
          key: "landingStatus",
          label: "Landing status",
          description:
            "On a branch other than main, show whether all its commits are on local main (✓main) or how far it is ahead and behind (→main ⇡3 ⇣2)",
        },
        {
          kind: "boolean",
          key: "issueLink",
          label: "Issue link",
          description: "Show and link GitHub issues named in the first user message",
        },
      ],
      afterPersist,
    }),
  );
}
