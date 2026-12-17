// Optional migration advisory for a global SuPi config in the default Pi agent dir.

import { lstatSync, statSync } from "node:fs";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

type MigrationNoticeContext = Pick<ExtensionContext, "hasUI"> & {
  mode?: ExtensionContext["mode"];
  ui: Pick<ExtensionContext["ui"], "notify">;
};

/**
 * Warn in an interactive TUI session when the legacy default agent config is a regular
 * file and the active global config is missing. Equal paths are skipped before any
 * filesystem call. Inspects metadata only: never reads file content, writes, or throws.
 */
export function notifySupiGlobalConfigMigration(
  ctx: MigrationNoticeContext,
  oldConfigPath: string,
  activeConfigPath: string,
): void {
  if (!ctx.hasUI || ctx.mode !== "tui") return;
  if (oldConfigPath === activeConfigPath) return;
  if (!isMissing(activeConfigPath) || !isRegularFile(oldConfigPath)) return;
  ctx.ui.notify(formatNotice(oldConfigPath, activeConfigPath), "warning");
}

function isMissing(configPath: string): boolean {
  try {
    return lstatSync(configPath, { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
}

function isRegularFile(configPath: string): boolean {
  try {
    return statSync(configPath, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

function formatNotice(oldConfigPath: string, activeConfigPath: string): string {
  return `SuPi found an old global config at ${quotePath(oldConfigPath)} but the active global config at ${quotePath(activeConfigPath)} is missing. Review the old file and copy the settings you want into the active path manually, then run /reload; ignore this notice to start with fresh settings.`;
}

function quotePath(path: string): string {
  const escaped = path.replace(/["\p{Cc}\p{Cf}\u2028\u2029]/gu, (char) => {
    if (char === '"') return '\\"';
    const code = char.codePointAt(0) ?? 0;
    return code <= 0xff ? `\\x${code.toString(16).padStart(2, "0")}` : `\\u{${code.toString(16)}}`;
  });
  return `"${escaped}"`;
}
