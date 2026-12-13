import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import type { ReviewProfileSummary } from "../../profile-catalogue.ts";
import { makeRunReviewExecute, type RunReviewExecuteOptions } from "./execute.ts";
import { promptGuidelines, promptSnippet, toolDescription } from "./guidance.ts";
import { runReviewSchemaFor } from "./input-schema.ts";
import { renderRunCall, renderRunResult } from "./render.ts";
import { reviewRunSpec } from "./spec.ts";

/** Register caller-defined Review execution for agents. */
export function registerReviewRunTool(
  pi: ExtensionAPI,
  options: Omit<RunReviewExecuteOptions, "events" | "parameters"> = {},
  profiles: readonly ReviewProfileSummary[] = [],
): void {
  const parameters = runReviewSchemaFor(profiles);
  declareToolOwner(reviewRunSpec.name, "supi-review");
  pi.registerTool({
    ...reviewRunSpec,
    parameters,
    description: toolDescription,
    promptSnippet,
    promptGuidelines: [...promptGuidelines],
    renderCall: renderRunCall,
    renderResult: renderRunResult,
    execute: makeRunReviewExecute({ ...options, parameters, events: pi.events }),
  });
}
