import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Processes } from "./session.ts";
import { resultSpec } from "./tool/process_result/spec.ts";
import { startSpec } from "./tool/process_start/spec.ts";

/** Internal factory, loaded only by offline sessions until activation. */
export const processes: ExtensionFactory = (pi) => {
  const session = new Processes();
  pi.registerTool({ ...startSpec, execute: startSpec.createExecute(session) });
  pi.registerTool({ ...resultSpec, execute: resultSpec.createExecute(session) });
};
