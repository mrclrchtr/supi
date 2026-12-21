import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import { matchesKey, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import {
  formatTuiTitleLine,
  renderSelectableRow,
  renderTuiHintLine,
} from "@mrclrchtr/supi-core/tui";
import type { Processes } from "./session.ts";

type Row = ReturnType<Processes["activity"]>[number];
type Screen = Parameters<ExtensionUIContext["custom"]>[0];

function clean(text: string) {
  return stripTerminalSequences(text).replace(/\p{Cc}/gu, " ");
}

const idWidth = 8;

function summary(row: Row) {
  return `${row.processId.slice(0, idWidth)} ${activityText(row)}`;
}

function activityText(row: Row) {
  const age =
    row.lastOutput === undefined
      ? "—"
      : `${Math.max(0, Math.floor((Date.now() - row.lastOutput) / 1000))}s ago`;
  return `${row.status} ${Math.floor(row.elapsedMs / 1000)}s · output ${age} · ${clean(row.label)}`;
}

function canStop(row?: Row) {
  return row?.status === "running" || row?.status === "starting";
}

/** Only IDs survive a redraw. Never substitute the next row for an unavailable selection. */
function viewer(session: Processes, ...[tui, theme, keys, done]: Parameters<Screen>) {
  let selected = session.activity()[0]?.processId;
  let opened = false;
  let confirming = false;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    done(undefined);
  }
  function confirmStop(data: string, row: Row | undefined) {
    confirming = false;
    if (row && matchesKey(data, "y") && canStop(row)) session.stop(row.processId);
  }
  function navigate(data: string, rows: Row[], index: number) {
    if (keys.matches(data, "tui.select.confirm")) opened = index >= 0;
    else if (keys.matches(data, "tui.select.up"))
      selected = rows[Math.max(0, index - 1)]?.processId;
    else if (keys.matches(data, "tui.select.down"))
      selected = rows[Math.min(rows.length - 1, index + 1)]?.processId;
  }
  return {
    close,
    refresh() {
      if (confirming && !canStop(session.activity().find((row) => row.processId === selected)))
        confirming = false;
      tui.requestRender();
    },
    invalidate() {},
    handleInput(data: string) {
      if (closed) return;
      const rows = session.activity();
      const index = rows.findIndex((row) => row.processId === selected);
      const row = rows[index];
      if (confirming) confirmStop(data, row);
      else if (keys.matches(data, "tui.select.cancel")) {
        if (!opened) return close();
        opened = false;
      } else if (opened) confirming = matchesKey(data, "x") && canStop(row);
      else navigate(data, rows, index);
      tui.requestRender();
    },
    render(width: number) {
      const rows = session.activity();
      const index = rows.findIndex((row) => row.processId === selected);
      const row = rows[index];
      const height = Math.max(1, tui.terminal.rows - 4);
      const offset = Math.max(0, index - height + 1);
      let body: string[];
      if (opened)
        body = row
          ? row.output.slice(-8192).trimEnd().split("\n").slice(-height).map(clean)
          : ["Process unavailable"];
      else
        body = rows.slice(offset, offset + height).map((item) =>
          renderSelectableRow({
            label: item.processId.slice(0, idWidth),
            value: activityText(item),
            indent: 2,
            maxIndent: 2,
            maxLabelWidth: idWidth,
            width,
            selected: item === row,
            theme,
          }),
        );
      const hints = opened ? ["Esc back"] : ["↑↓ move", "Enter logs", "Esc close"];
      if (opened && canStop(row)) hints.unshift("x stop");
      return [
        formatTuiTitleLine(opened && row ? summary(row) : "Processes", theme),
        ...(body.length ? body : ["No processes"]),
        renderTuiHintLine(
          confirming ? ["Stop this process? y confirm", "Esc cancel"] : hints,
          theme,
          width,
        ),
      ].map((line) => truncateToWidth(line, width));
    },
  };
}

/** Refresh only the terminal while work is active, without collecting a result. */
export function registerViewer(pi: ExtensionAPI, session: Processes) {
  let tick: NodeJS.Timeout | undefined;
  let dialog: ReturnType<typeof viewer> | undefined;
  function update(ctx: ExtensionContext) {
    if (ctx.mode !== "tui") return;
    const active = session.activity().filter((row) => row.active);
    if (active.length) {
      const lines = active.slice(0, 3).map((row) => truncateToWidth(summary(row), 96));
      if (active.length > 3) lines.push(`+${active.length - 3} more · /supi-processes`);
      ctx.ui.setWidget("supi-processes", lines);
      tick ??= setInterval(() => update(ctx), 500);
    } else {
      clearInterval(tick);
      tick = undefined;
      ctx.ui.setWidget("supi-processes", undefined);
    }
    dialog?.refresh();
  }
  pi.on("tool_result", (event, ctx) => {
    if (event.toolName === "process_start") update(ctx);
  });
  pi.on("session_tree", (_event, ctx) => update(ctx));
  pi.on("session_shutdown", (_event, ctx) => {
    clearInterval(tick);
    dialog?.close();
    if (ctx.mode === "tui") ctx.ui.setWidget("supi-processes", undefined);
  });
  pi.registerCommand("supi-processes", {
    description: "Follow background commands and stop a selected process",
    async handler(_args, ctx) {
      if (ctx.mode !== "tui" || dialog) return;
      try {
        await ctx.ui.custom<unknown>(
          (...args) => {
            dialog = viewer(session, ...args);
            return dialog;
          },
          { overlay: true },
        );
      } finally {
        dialog = undefined;
      }
    },
  });
}
