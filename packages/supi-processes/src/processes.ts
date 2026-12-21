import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { registerProcessSettings } from "./config.ts";
import { Processes } from "./session.ts";
import { listSpec } from "./tool/process_list/spec.ts";
import { resultSpec } from "./tool/process_result/spec.ts";
import { startSpec } from "./tool/process_start/spec.ts";
import { stopSpec } from "./tool/process_stop/spec.ts";

/** Internal factory, loaded only by offline sessions until activation. */
export const processes: ExtensionFactory = (pi) => {
  registerProcessSettings(pi);
  const session = new Processes();
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName === startSpec.name)
      session.prepare(event.toolCallId, event.parentToolCallId ?? event.toolCallId, ctx);
  });
  pi.on("tool_execution_end", (event) => {
    if (event.toolName === startSpec.name) session.forget(event.toolCallId);
  });
  pi.on("session_shutdown", () => session.close());
  pi.on("session_tree", () => session.refresh());
  pi.on("agent_start", (_event, ctx) => session.observeParent(ctx.signal));
  pi.on("agent_settled", (event) => {
    if (event.aborted) session.abortParent();
    session.observeParent(undefined);
  });
  pi.on("input", (event) => {
    if (event.source !== "extension") session.resumeDelivery();
  });
  declareToolOwner(listSpec.name, "supi-processes");
  pi.registerTool({ ...listSpec, execute: listSpec.createExecute(session) });
  declareToolOwner(startSpec.name, "supi-processes");
  pi.registerTool({ ...startSpec, execute: startSpec.createExecute(session) });
  declareToolOwner(stopSpec.name, "supi-processes");
  pi.registerTool({ ...stopSpec, execute: stopSpec.createExecute(session) });
  declareToolOwner(resultSpec.name, "supi-processes");
  pi.registerTool({ ...resultSpec, execute: resultSpec.createExecute(session) });
};
