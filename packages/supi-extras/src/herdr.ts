/**
 * Herdr TUI integration: session-named tabs and Herdr-owned status signals.
 *
 * Active only inside a Herdr TUI pane (`detectTerminalHost() === "herdr-tui"`) and in Pi's
 * TUI mode; `HERDR_*` variables that leaked into a Herdr app terminal are ignored. It
 * - forwards waiting dialogs as `herdr:blocked`, which Herdr's own Pi integration turns into
 *   the pane's `blocked` state: Pi's `ui_prompt_start` / `ui_prompt_end` for `select`,
 *   `confirm`, `input`, and `editor`, and `WAITING_UI_START_EVENT` for custom screens. Pi
 *   reports every `ctx.ui.custom()` as a prompt, also viewers and loaders, so a custom
 *   screen counts only when it announces that it waits for the user;
 * - shows working Agent Runs (`AGENT_RUNS_WORKING_EVENT`) in the pane's `idle` and `done`
 *   state labels, because they keep working after the parent turn, which Herdr reports
 *   as finished;
 * - names the tab `π <session name>`, or `π <directory>` while the session is unnamed,
 *   and the pane's sidebar agent `pi: <session name>`, through the `herdr` CLI;
 * - reports the pane tokens `$model`, `$thinking`, `$ctx`, and `$cost` (see {@link formatSidebarTokens})
 *   for `[ui.sidebar.agents]` rows, and clears them when Pi quits.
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
import {
  AGENT_RUNS_WORKING_EVENT,
  WAITING_UI_END_EVENT,
  WAITING_UI_START_EVENT,
  type WaitingUiEvent,
} from "@mrclrchtr/supi-core/session";
import { detectTerminalHost } from "@mrclrchtr/supi-core/terminal";
import { HerdrBlockedState } from "./herdr-blocked.ts";
import { errorText, parseResult } from "./herdr-cli.ts";
import { gatherUsage, type UsageEntry } from "./supi-footer-helpers.ts";

/** Metadata source id supi reports under; distinct from Herdr's own `herdr:pi`. */
const METADATA_SOURCE = "supi:pi";
/**
 * Separate source for the Agent Run state labels: Herdr replaces all presentation fields of a
 * source on each report, so sharing {@link METADATA_SOURCE} would drop the labels.
 */
const AGENT_RUNS_SOURCE = "supi:pi:agent-runs";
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

/**
 * Pane token names supi reports; Herdr shows them in sidebar rows as `$model`, `$thinking`,
 * `$ctx`, and `$cost`.
 */
export const SIDEBAR_TOKEN_NAMES = ["model", "thinking", "ctx", "cost"] as const;

export type SidebarTokens = Record<(typeof SIDEBAR_TOKEN_NAMES)[number], string | undefined>;

/**
 * Format the sidebar tokens. An `undefined` value clears the token in Herdr.
 * - `model`: model id, e.g. `claude-opus-5-5`;
 * - `thinking`: thinking level, e.g. `high`; omitted when thinking is off;
 * - `ctx`: context usage rounded to whole percent, e.g. `42%`; unknown right after compaction;
 * - `cost`: session cost in dollars without a unit, e.g. `1.83`; omitted at zero, for example on
 *   subscriptions.
 *
 * `cost` is a bare number so Herdr's numeric sidebar rules (`gt`, `lt`) can match it. `ctx` keeps
 * its `%`, because Herdr cannot add a unit; color it with text rules such as `starts_with`.
 */
export function formatSidebarTokens(input: {
  modelId?: string;
  thinkingLevel?: string;
  contextPercent?: number | null;
  cost: number;
}): SidebarTokens {
  const { modelId, thinkingLevel, contextPercent, cost } = input;
  return {
    model: modelId,
    thinking: thinkingLevel && thinkingLevel !== "off" ? thinkingLevel : undefined,
    ctx: contextPercent == null ? undefined : `${Math.round(contextPercent)}%`,
    cost: cost > 0 ? cost.toFixed(2) : undefined,
  };
}

/** Format the label that replaces Herdr's `idle` or `done` state while Agent Runs work. */
export function formatAgentRunsLabel(state: "idle" | "done", working: number): string {
  return `${state} · ${working} agent run${working === 1 ? "" : "s"}`;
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
  let tabNaming: Promise<boolean> = Promise.resolve(true);
  let seq = Date.now() * 1000;
  let syncPending = false;
  let tabPending = false;
  let syncRunning: Promise<void> | undefined;
  /** Last metadata report Herdr accepted, without `--seq`; an unchanged report is skipped. */
  let lastMetadata: string | undefined;
  const blocked = new HerdrBlockedState((event) => pi.events.emit("herdr:blocked", event));
  let agentRuns = 0;
  /** Agent Run count Herdr shows; `undefined` until the first report of a session. */
  let reportedAgentRuns: number | undefined;
  let agentRunsPending = false;
  let agentRunsRunning: Promise<void> | undefined;
  const unregisterBusHandlers: Array<() => void> = [];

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

  function sidebarTokens(): SidebarTokens {
    let thinkingLevel: string | undefined;
    let contextPercent: number | null | undefined;
    let cost = 0;
    try {
      thinkingLevel = pi.getThinkingLevel();
    } catch {
      // Without a thinking level the thinking token is cleared.
    }
    try {
      contextPercent = ctx?.getContextUsage()?.percent;
    } catch {
      // A stale context has no usage; the token is cleared.
    }
    try {
      const entries = ctx?.sessionManager.getEntries() ?? [];
      cost = gatherUsage(entries as ReadonlyArray<UsageEntry>).totalCost;
    } catch {
      // Without entries the cost token is cleared.
    }
    return formatSidebarTokens({ modelId: ctx?.model?.id, thinkingLevel, contextPercent, cost });
  }

  /** Report the sidebar agent name and tokens in one call; skip it when nothing changed. */
  async function reportMetadata(name: string | undefined) {
    const tokens = sidebarTokens();
    const fields = ["--agent", "pi", "--applies-to-source", HERDR_PI_SOURCE];
    fields.push(...(name ? ["--display-agent", `pi: ${name}`] : ["--clear-display-agent"]));
    for (const key of SIDEBAR_TOKEN_NAMES) {
      const value = tokens[key];
      fields.push(...(value ? ["--token", `${key}=${value}`] : ["--clear-token", key]));
    }
    const fingerprint = fields.join("\0");
    if (fingerprint === lastMetadata) return;
    await sendMetadata(fields);
    lastMetadata = fingerprint;
  }

  async function sendMetadata(fields: string[]) {
    seq += 1;
    const base = ["pane", "report-metadata", paneId as string, "--source", METADATA_SOURCE];
    await call([...base, "--seq", String(seq), ...fields]);
  }

  /** Remove the tokens of a quitting Pi; Herdr keeps pane tokens until they are cleared. */
  async function clearTokens() {
    await sendMetadata(SIDEBAR_TOKEN_NAMES.flatMap((key) => ["--clear-token", key]));
    lastMetadata = undefined;
  }

  async function reportAgentRuns(working: number) {
    seq += 1;
    const args = ["pane", "report-metadata", paneId as string, "--source", AGENT_RUNS_SOURCE];
    args.push("--agent", "pi", "--applies-to-source", HERDR_PI_SOURCE, "--seq", String(seq));
    if (working > 0) {
      args.push("--state-label", `idle=${formatAgentRunsLabel("idle", working)}`);
      args.push("--state-label", `done=${formatAgentRunsLabel("done", working)}`);
    } else {
      args.push("--clear-state-labels");
    }
    await call(args);
    reportedAgentRuns = working;
  }

  /** Coalesce Agent Run reports like {@link scheduleSync}: only the latest count is sent. */
  function scheduleAgentRuns() {
    if (!active) return;
    agentRunsPending = true;
    if (agentRunsRunning !== undefined) return;
    agentRunsRunning = (async () => {
      while (agentRunsPending && active) {
        agentRunsPending = false;
        if (agentRuns === reportedAgentRuns) continue;
        try {
          await reportAgentRuns(agentRuns);
        } catch (error) {
          report(error, "agent run report");
        }
      }
    })().finally(() => {
      agentRunsRunning = undefined;
    });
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

  async function syncOnce(syncTab: boolean) {
    const name = sessionName();
    try {
      await reportMetadata(name);
    } catch (error) {
      report(error, "agent metadata report");
    }
    if (!syncTab) return;
    // The directory tells worktrees of one workspace apart until the session is named.
    const tabName = name ?? (ctx?.cwd ? path.basename(ctx.cwd) : undefined);
    if (!tabName) return;
    try {
      await renameTab(tabName);
    } catch (error) {
      report(error, "tab rename");
    }
  }

  /**
   * Coalesce updates: at most one sync runs, and only the latest state is sent next.
   * `syncTab` is false for metadata-only changes (model, usage), which skip the tab lookups.
   */
  function scheduleSync(syncTab = true) {
    if (!active) return;
    syncPending = true;
    tabPending ||= syncTab;
    if (syncRunning !== undefined) return;
    syncRunning = (async () => {
      while (syncPending && active) {
        syncPending = false;
        const nextTab = tabPending;
        tabPending = false;
        await syncOnce(nextTab);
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

  unregisterBusHandlers.push(
    pi.events.on(WAITING_UI_START_EVENT, (data) => {
      if (active) blocked.openWaitingUi((data as WaitingUiEvent | undefined)?.label);
    }),
    pi.events.on(WAITING_UI_END_EVENT, () => blocked.closeWaitingUi()),
    pi.events.on(AGENT_RUNS_WORKING_EVENT, (data) => {
      const count = (data as { working?: unknown } | undefined)?.working;
      if (typeof count !== "number" || !Number.isInteger(count) || count < 0) return;
      agentRuns = count;
      scheduleAgentRuns();
    }),
  );

  pi.on("session_start", async (_event, nextCtx) => {
    ctx = nextCtx;
    active = nextCtx.mode === "tui";
    shuttingDown = false;
    warned = false;
    lastMetadata = undefined;
    blocked.reset();
    // Clear labels a previous Pi process may have left.
    reportedAgentRuns = undefined;
    if (!active) return;
    tabNaming = detectAutoTitlePlugin();
    scheduleSync();
    scheduleAgentRuns();
  });

  pi.on("session_info_changed", async () => scheduleSync());
  pi.on("model_select", async () => scheduleSync(false));
  pi.on("thinking_level_select", async () => scheduleSync(false));
  pi.on("turn_end", async () => scheduleSync(false));
  pi.on("session_compact", async () => scheduleSync(false));

  pi.on("ui_prompt_start", async (event) => {
    // Custom screens announce a wait through WAITING_UI_START_EVENT instead.
    if (active && event.kind !== "custom") blocked.openDialog(event.title);
  });

  pi.on("ui_prompt_end", async () => blocked.closeDialog());

  pi.on("session_shutdown", async (event) => {
    blocked.reset();
    for (const unregister of unregisterBusHandlers.splice(0)) unregister();
    agentRuns = 0;
    if (!active) return;
    shuttingDown = true;
    active = false;
    if (event.reason !== "quit") return;
    const reset = (async () => {
      await Promise.all([syncRunning, agentRunsRunning]);
      await Promise.all([
        resetTab().catch((error) => report(error, "tab reset")),
        clearTokens().catch((error) => report(error, "token clear")),
        reportedAgentRuns
          ? reportAgentRuns(0).catch((error) => report(error, "agent run report"))
          : undefined,
      ]);
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, QUIT_BUDGET_MS);
      timer.unref?.();
    });
    await Promise.race([reset, budget]);
    clearTimeout(timer);
  });
}
