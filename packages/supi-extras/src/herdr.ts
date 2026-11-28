/**
 * Herdr TUI integration: session-named tabs and Herdr-owned status signals.
 *
 * Active only inside a Herdr TUI pane (`detectTerminalHost() === "herdr-tui"`) and in Pi's
 * TUI mode; `HERDR_*` variables that leaked into a Herdr app terminal are ignored. It
 * - forwards Pi's `ui_prompt_start` / `ui_prompt_end` as `herdr:blocked`, which Herdr's
 *   own Pi integration turns into the pane's `blocked` state;
 * - names the tab `π <session name>`, or `π <directory>` while the session is unnamed,
 *   and the pane's sidebar agent `pi: <session name>`, through the `herdr` CLI.
 *
 * Tab ownership needs no stored state: supi overwrites a label only when it is all digits
 * (Herdr's default) or starts with `π `. A label the user typed is never touched. On quit,
 * a label supi owns goes back to the tab's position.
 *
 * Title decorations and the bell are suppressed separately through
 * `isTerminalStatusExternal` in `@mrclrchtr/supi-core/terminal`.
 */

import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import { detectTerminalHost } from "@mrclrchtr/supi-core/terminal";

/** Metadata source id supi reports under; distinct from Herdr's own `herdr:pi`. */
const METADATA_SOURCE = "supi:pi";
const HERDR_PI_SOURCE = "herdr:pi";
const AUTO_TITLE_PLUGIN_ID = "herdr.auto-title";
const TAB_LABEL_PREFIX = "π ";
/** Maximum tab label length in characters, including the `π ` prefix. */
export const MAX_TAB_LABEL_LENGTH = 30;
/** Upper bound for one `herdr` CLI call. */
const CALL_TIMEOUT_MS = 1500;
/** Upper bound for the label reset that delays Pi's exit. */
const QUIT_BUDGET_MS = 1500;

/** Format the tab label for a session name, truncated with `…` to {@link MAX_TAB_LABEL_LENGTH}. */
export function formatTabLabel(sessionName: string): string {
  const chars = Array.from(`${TAB_LABEL_PREFIX}${sessionName}`);
  if (chars.length <= MAX_TAB_LABEL_LENGTH) return chars.join("");
  return `${chars.slice(0, MAX_TAB_LABEL_LENGTH - 1).join("")}…`;
}

/** Whether supi may overwrite a tab label: Herdr's all-digit default or a label supi set. */
export function isSupiTabLabel(label: string): boolean {
  return /^\d+$/.test(label) || label.startsWith(TAB_LABEL_PREFIX);
}

interface PaneInfo {
  tab_id: string;
  workspace_id: string;
}

interface TabInfo {
  tab_id: string;
  workspace_id: string;
  label: string;
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: Herdr session state and event wiring are intentionally colocated
export default function herdr(pi: ExtensionAPI) {
  if (detectTerminalHost() !== "herdr-tui") return;
  const paneId = process.env.HERDR_PANE_ID;
  if (!paneId) return;
  const bin = process.env.HERDR_BIN_PATH || "herdr";

  let ctx: ExtensionContext | undefined;
  let active = false;
  let shuttingDown = false;
  let warned = false;
  let blocked = false;
  let tabNaming: Promise<boolean> = Promise.resolve(true);
  let seq = Date.now() * 1000;
  let syncPending = false;
  let syncRunning: Promise<void> | undefined;

  function report(error: unknown, operation: string) {
    const message = error instanceof Error ? error.message : String(error);
    recordDebugEvent({
      source: "supi-extras",
      level: "warning",
      category: "herdr",
      message: `Herdr ${operation} failed: ${message}`,
      cwd: ctx?.cwd,
      data: { operation, error: message },
    });
    if (warned || shuttingDown || !ctx) return;
    warned = true;
    try {
      ctx.ui.notify(`Herdr integration: ${operation} failed (${message})`, "warning");
    } catch {
      // A stale context cannot show the warning; the debug event remains.
    }
  }

  async function call(args: string[]): Promise<unknown> {
    const result = await pi.exec(bin, args, { timeout: CALL_TIMEOUT_MS });
    if (result.killed) throw new Error(`herdr ${args[0]} ${args[1]} timed out`);
    if (result.code !== 0) throw new Error(`herdr ${args[0]} ${args[1]}: ${errorText(result)}`);
    return parseResult(result.stdout);
  }

  function sessionName(): string | undefined {
    try {
      const name = ctx?.sessionManager.getSessionName()?.replace(/\s+/g, " ").trim();
      return name || undefined;
    } catch {
      return undefined;
    }
  }

  async function currentPane(): Promise<PaneInfo> {
    const result = (await call(["pane", "get", paneId as string])) as { pane?: PaneInfo };
    if (!result?.pane?.tab_id) throw new Error("herdr pane get returned no tab");
    return result.pane;
  }

  async function detectAutoTitlePlugin(): Promise<boolean> {
    try {
      const result = (await call([
        "plugin",
        "list",
        "--plugin",
        AUTO_TITLE_PLUGIN_ID,
        "--json",
      ])) as {
        plugins?: Array<{ enabled?: boolean }>;
      };
      const installed = (result?.plugins ?? []).some((plugin) => plugin.enabled !== false);
      return !installed;
    } catch (error) {
      // An optional probe: keep naming tabs, record why the check failed.
      recordDebugEvent({
        source: "supi-extras",
        level: "debug",
        category: "herdr",
        message: `Herdr plugin check failed: ${error instanceof Error ? error.message : String(error)}`,
        cwd: ctx?.cwd,
      });
      return true;
    }
  }

  async function reportDisplayAgent(name: string | undefined) {
    seq += 1;
    const args = [
      "pane",
      "report-metadata",
      paneId as string,
      "--source",
      METADATA_SOURCE,
      "--agent",
      "pi",
      "--applies-to-source",
      HERDR_PI_SOURCE,
      "--seq",
      String(seq),
    ];
    args.push(...(name ? ["--display-agent", `pi: ${name}`] : ["--clear-display-agent"]));
    await call(args);
  }

  async function renameTab(name: string) {
    if (!(await tabNaming)) return;
    const pane = await currentPane();
    const result = (await call(["tab", "get", pane.tab_id])) as { tab?: TabInfo };
    const label = result?.tab?.label ?? "";
    const desired = formatTabLabel(name);
    if (label === desired || !isSupiTabLabel(label)) return;
    await call(["tab", "rename", pane.tab_id, desired]);
  }

  async function syncOnce() {
    const name = sessionName();
    try {
      await reportDisplayAgent(name);
    } catch (error) {
      report(error, "agent name report");
    }
    // The directory tells worktrees of one workspace apart until the session is named.
    const tabName = name ?? (ctx?.cwd ? path.basename(ctx.cwd) : undefined);
    if (!tabName) return;
    try {
      await renameTab(tabName);
    } catch (error) {
      report(error, "tab rename");
    }
  }

  /** Coalesce updates: at most one sync runs, and only the latest name is sent next. */
  function scheduleSync() {
    if (!active) return;
    syncPending = true;
    if (syncRunning !== undefined) return;
    syncRunning = (async () => {
      while (syncPending && active) {
        syncPending = false;
        await syncOnce();
      }
    })().finally(() => {
      syncRunning = undefined;
    });
  }

  /** Give a label supi owns back to the tab's position in its workspace. */
  async function resetTab() {
    if (!(await tabNaming)) return;
    const pane = await currentPane();
    const result = (await call(["tab", "list", "--workspace", pane.workspace_id])) as {
      tabs?: TabInfo[];
    };
    const tabs = (result?.tabs ?? []).filter((tab) => tab.workspace_id === pane.workspace_id);
    const index = tabs.findIndex((tab) => tab.tab_id === pane.tab_id);
    const tab = tabs[index];
    if (!tab?.label.startsWith(TAB_LABEL_PREFIX)) return;
    await call(["tab", "rename", tab.tab_id, String(index + 1)]);
  }

  function setBlocked(next: boolean, label?: string) {
    if (blocked === next) return;
    blocked = next;
    pi.events.emit("herdr:blocked", next ? { active: true, label } : { active: false });
  }

  pi.on("session_start", async (_event, nextCtx) => {
    ctx = nextCtx;
    active = nextCtx.mode === "tui";
    shuttingDown = false;
    warned = false;
    if (!active) return;
    tabNaming = detectAutoTitlePlugin();
    scheduleSync();
  });

  pi.on("session_info_changed", async () => scheduleSync());

  pi.on("ui_prompt_start", async (event) => {
    if (active) setBlocked(true, event.title);
  });

  pi.on("ui_prompt_end", async () => setBlocked(false));

  pi.on("session_shutdown", async (event) => {
    setBlocked(false);
    if (!active) return;
    shuttingDown = true;
    active = false;
    if (event.reason !== "quit") return;
    const reset = (async () => {
      await syncRunning;
      await resetTab();
    })().catch((error) => report(error, "tab reset"));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, QUIT_BUDGET_MS);
      timer.unref?.();
    });
    await Promise.race([reset, budget]);
    clearTimeout(timer);
  });
}

function parseResult(stdout: string): unknown {
  if (!stdout.trim()) return undefined;
  try {
    return (JSON.parse(stdout) as { result?: unknown }).result;
  } catch {
    return undefined;
  }
}

function errorText(result: { stderr: string; code: number }): string {
  const stderr = result.stderr.trim();
  try {
    const message = (JSON.parse(stderr) as { error?: { message?: string } }).error?.message;
    if (message) return message;
  } catch {
    // Not a Herdr JSON error; fall back to the first line.
  }
  return stderr.split("\n")[0] || `exit code ${result.code}`;
}
