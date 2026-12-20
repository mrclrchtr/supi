import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { Processes } from "./session.ts";
import { resultSpec } from "./tool/process_result/spec.ts";
import { startSpec } from "./tool/process_start/spec.ts";

import { stopSpec } from "./tool/process_stop/spec.ts";

/** Internal factory, loaded only by offline sessions until activation. */
export const processes: ExtensionFactory = (pi) => {
  const session = new Processes();
  declareToolOwner(startSpec.name, "supi-processes");
  pi.registerTool({ ...startSpec, execute: startSpec.createExecute(session) });
  declareToolOwner(stopSpec.name, "supi-processes");
  pi.registerTool({ ...stopSpec, execute: stopSpec.createExecute(session) });
  declareToolOwner(resultSpec.name, "supi-processes");
  pi.registerTool({ ...resultSpec, execute: resultSpec.createExecute(session) });
};
