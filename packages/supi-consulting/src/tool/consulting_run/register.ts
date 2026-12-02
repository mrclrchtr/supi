import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import type { ConsultingAgentAdapter, ConsultingAgentAvailability } from "../../agents/types.ts";
import type { ConversationHandleStore } from "../../conversation/handles.ts";
import { makeConsultingRunExecute } from "./execute.ts";
import { promptGuidelines, promptSnippet, toolDescription } from "./guidance.ts";
import { renderConsultingCall, renderConsultingResult } from "./render.ts";
import { buildConsultingRunParameters, consultingRunSpec } from "./spec.ts";

/** Dependencies needed by the dynamically registered tool. */
export interface RegisterConsultingRunOptions {
  pi: ExtensionAPI;
  adapter: ConsultingAgentAdapter;
  availability: ConsultingAgentAvailability;
  handles: ConversationHandleStore;
  /** Override the user home for scoped configuration loading. */
  homeDir?: string;
}

/** Register consulting_run from one immutable availability snapshot. */
export function registerConsultingRunTool(options: RegisterConsultingRunOptions): void {
  const parameters = buildConsultingRunParameters(
    options.availability.agent,
    options.availability.catalogue,
    options.availability.modelGuidance,
  );
  declareToolOwner(consultingRunSpec.name, "supi-consulting");
  options.pi.registerTool({
    ...consultingRunSpec,
    description: toolDescription,
    promptSnippet,
    promptGuidelines: [...promptGuidelines],
    parameters,
    renderCall: renderConsultingCall,
    renderResult: renderConsultingResult,
    execute: makeConsultingRunExecute({
      pi: options.pi,
      adapter: options.adapter,
      availability: options.availability,
      handles: options.handles,
      homeDir: options.homeDir,
    }),
  });
}
