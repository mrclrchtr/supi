// One session-start notice run about ignored project SuPi settings and a legacy global config.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CONFIG_DIR_NAME, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getSupiConfigPath, readStoredSupiConfigSection } from "./config.ts";
import { notifySupiGlobalConfigMigration } from "./global-config-migration.ts";
import { isSupiProjectConfigTrusted } from "./project-trust.ts";
import {
  appliesWithoutTrust,
  getDeclaredSupiConfigSections,
  getDeclaredSupiProjectResources,
  getSupiProjectTrustPolicy,
} from "./sections.ts";

const NOTIFIED_SESSIONS_KEY = Symbol.for("@mrclrchtr/supi-core/ignored-project-config-notice");

type NoticeContext = Pick<ExtensionContext, "cwd" | "isProjectTrusted" | "hasUI"> & {
  mode?: ExtensionContext["mode"];
  ui: Pick<ExtensionContext["ui"], "notify">;
  sessionManager: Pick<ExtensionContext["sessionManager"], "getSessionId">;
};

/**
 * Project settings, as `section.key`, and declared `.pi/supi/` resources, as
 * `.pi/supi/<path>`, that the project sets but that do not apply because the project is not
 * trusted. Empty for a trusted project. With `sections`, only those sections are checked and
 * resources are skipped.
 */
export function findIgnoredSupiProjectSettings(
  ctx: Pick<ExtensionContext, "cwd" | "isProjectTrusted">,
  options: {
    /** Limit the check to these declared sections; all declared sections when omitted. */
    sections?: readonly string[];
  } = {},
): string[] {
  const sections = options.sections ?? getDeclaredSupiConfigSections();
  const ignored = [...sections].sort(byName).flatMap((section) => gatedKeys(ctx.cwd, section));
  if (!options.sections) ignored.push(...presentResources(ctx.cwd));
  if (ignored.length === 0 || isSupiProjectConfigTrusted(ctx)) return [];
  return ignored;
}

const byName = (a: string, b: string) => a.localeCompare(b);

/** Project keys of `section`, as `section.key`, that need trust. */
function gatedKeys(cwd: string, section: string): string[] {
  const values = readStoredSupiConfigSection(section, cwd, { scope: "project" });
  if (!values) return [];
  const policy = getSupiProjectTrustPolicy(section);
  return Object.keys(values)
    .sort(byName)
    .filter((key) => !appliesWithoutTrust(policy, key, values[key]))
    .map((key) => `${section}.${key}`);
}

/** Declared `.pi/supi/` resources that exist in the project. */
function presentResources(cwd: string): string[] {
  return getDeclaredSupiProjectResources()
    .sort(byName)
    .filter((resource) => existsSync(join(cwd, CONFIG_DIR_NAME, "supi", resource)))
    .map((resource) => `${CONFIG_DIR_NAME}/supi/${resource}`);
}

/** Explain project settings that an untrusted project sets but that do not apply. */
export function formatIgnoredSupiProjectSettingsNote(settings: readonly string[]): string {
  return `Project SuPi settings ignored because this project is not trusted: ${settings.join(", ")}. Global settings apply instead. To apply them, save a trust decision with /trust in interactive Pi.`;
}

/**
 * Warn once per session, across all SuPi packages, about project settings that do not apply
 * because the project is not trusted, and once per interactive TUI session about a global
 * config left in the default Pi agent directory. Does nothing without a UI. Every package
 * that declares a config section calls it from its own `session_start` handler.
 */
export function notifyIgnoredSupiProjectSettings(ctx: NoticeContext): void {
  if (!ctx.hasUI) return;
  if (!claimSessionNotice(ctx.sessionManager.getSessionId())) return;
  const ignored = findIgnoredSupiProjectSettings(ctx);
  if (ignored.length > 0) ctx.ui.notify(formatIgnoredSupiProjectSettingsNote(ignored), "warning");
  notifySupiGlobalConfigMigration(
    ctx,
    join(homedir(), CONFIG_DIR_NAME, "agent", "supi", "config.json"),
    getSupiConfigPath("global", ctx.cwd),
  );
}

function claimSessionNotice(sessionId: string): boolean {
  const store = globalThis as Record<symbol, Set<string> | undefined>;
  const notified = store[NOTIFIED_SESSIONS_KEY] ?? new Set<string>();
  store[NOTIFIED_SESSIONS_KEY] = notified;
  if (notified.has(sessionId)) return false;
  notified.add(sessionId);
  return true;
}
