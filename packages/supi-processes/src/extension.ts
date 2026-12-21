import type { ExtensionFactory, MessageRenderer } from "@earendil-works/pi-coding-agent";
import { notifyIgnoredSupiProjectSettings } from "@mrclrchtr/supi-core/config";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import { isAgentRunChild } from "@mrclrchtr/supi-core/session";
import { renderTuiHintLine } from "@mrclrchtr/supi-core/tui";
import { registerProcessSettings } from "./config.ts";
import { Processes } from "./session.ts";
import { listSpec } from "./tool/process_list/spec.ts";
import { resultSpec } from "./tool/process_result/spec.ts";
import { startSpec } from "./tool/process_start/spec.ts";
import { stopSpec } from "./tool/process_stop/spec.ts";
import { processRenderers } from "./tool/render.ts";
import { registerViewer } from "./viewer.ts";

const noticeType = "supi-process-complete";
const matchType = "supi-process-match";

/** Register session-owned background Bash tools, notices, settings, and viewer. */
const processes: ExtensionFactory = (pi) => {
  if (isAgentRunChild(pi)) return;
  registerProcessSettings(pi);
  pi.on("session_start", (_event, ctx) => notifyIgnoredSupiProjectSettings(ctx));
  const renderNotice: MessageRenderer<{ processId: string; status: string; exit_code?: number }> = (
    { customType, details },
    _options,
    theme,
  ) => ({
    invalidate() {},
    render(width) {
      const exit = details?.exit_code === undefined ? "" : ` (exit ${details.exit_code})`;
      const label = details
        ? `Process ${details.processId.slice(0, 8)} ${customType === matchType ? "log match" : details.status}${exit}`
        : "Process finished";
      return [renderTuiHintLine([label], theme, width)];
    },
  });
  pi.registerMessageRenderer(noticeType, renderNotice);
  pi.registerMessageRenderer(matchType, renderNotice);
  const session = new Processes((view, matches) => {
    const live = view.status === "running";
    const hints = matches.map(({ rule, count, first, last }) => {
      const lines = first === last ? `line ${first}` : `first line ${first}, last line ${last}`;
      return `rule ${rule}: ${count} (${lines})`;
    });
    const summary = hints.length ? ` Log matches: ${hints.join("; ")}.` : "";
    const exit = "exit_code" in view ? ` exit_code=${view.exit_code}` : "";
    // sendMessage returns void. Only immediate failures reach this catch; Pi reports
    // later failures via send_message and may already have stored the notice. Never retry.
    try {
      const notice = {
        details: {
          processId: view.processId,
          status: view.status,
          ...(matches.length && { matches }),
          ...("exit_code" in view && { exit_code: view.exit_code }),
        },
        content: `Process ${view.processId} ${view.status}${exit}.${summary} Collect with process_result({processId: "${view.processId}"}).`,
      };
      pi.sendMessage(
        live
          ? { customType: matchType, display: true, ...notice }
          : { customType: noticeType, display: true, ...notice },
        { deliverAs: "steer", triggerTurn: true },
      );
    } catch {
      recordDebugEvent({
        source: "supi-processes",
        level: "warning",
        category: "completion",
        message: "Process notice delivery failed. The result remains available.",
      });
    }
  });
  registerViewer(pi, session);
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName === startSpec.name)
      session.prepare(event.toolCallId, event.parentToolCallId ?? event.toolCallId, ctx);
  });
  pi.on("tool_execution_end", (event) => {
    if (event.toolName === startSpec.name) session.forget(event.toolCallId);
    if (event.toolName === resultSpec.name)
      session.notices.readResult(
        event.parentToolCallId ?? event.toolCallId,
        event.result?.structuredContent,
        event.isError,
        event.result?.content,
      );
  });
  pi.on("context", (event) => {
    let visible: Set<string> | undefined;
    const messages = event.messages.filter((message) => {
      if (
        message.role !== "custom" ||
        (message.customType !== noticeType && message.customType !== matchType)
      )
        return true;
      visible ??= session.visibleProcesses();
      const { details } = message;
      return (
        !!details &&
        typeof details === "object" &&
        "processId" in details &&
        typeof details.processId === "string" &&
        visible.has(details.processId)
      );
    });
    if (messages.length !== event.messages.length) return { messages };
  });
  pi.on("turn_end", (_event, ctx) => session.notices.deliver(ctx));
  pi.on("session_shutdown", () => session.close());
  pi.on("session_tree", (_event, ctx) => {
    session.refresh();
    session.notices.scheduleWake(ctx);
  });
  pi.on("session_compact", (event, ctx) => {
    if (event.reason === "manual") session.notices.scheduleWake(ctx);
  });
  pi.on("session_compact_failed", (event, ctx) => {
    if (event.reason === "manual") session.notices.scheduleWake(ctx);
  });
  pi.on("agent_start", (_event, ctx) => session.observeParent(ctx.signal));
  pi.on("agent_settled", (event, ctx) => {
    if (event.aborted) session.abortParent();
    session.observeParent(undefined);
    session.notices.deliver(ctx);
  });
  pi.on("input", (event) => {
    if (event.source !== "extension") session.resumeDelivery();
  });
  declareToolOwner(listSpec.name, "supi-processes");
  pi.registerTool({
    ...listSpec,
    ...processRenderers(listSpec.name),
    execute: listSpec.createExecute(session),
  });
  declareToolOwner(startSpec.name, "supi-processes");
  pi.registerTool({
    ...startSpec,
    ...processRenderers(startSpec.name),
    execute: startSpec.createExecute(session),
  });
  declareToolOwner(stopSpec.name, "supi-processes");
  pi.registerTool({
    ...stopSpec,
    ...processRenderers(stopSpec.name),
    execute: stopSpec.createExecute(session),
  });
  declareToolOwner(resultSpec.name, "supi-processes");
  pi.registerTool({
    ...resultSpec,
    ...processRenderers(resultSpec.name),
    execute: resultSpec.createExecute(session),
  });
};

export default processes;
