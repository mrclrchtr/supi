import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import type { ReviewProfileSummary } from "../../profile-catalogue.ts";
import { additionalSlotSnapshot } from "./additional.ts";
import { makeRunReviewExecute, type RunReviewExecuteOptions } from "./execute.ts";
import { promptGuidelines, promptSnippet, reviewDescription } from "./guidance.ts";
import { renderRunCall, renderRunResult } from "./render.ts";
import { reviewRunSpecFor } from "./spec.ts";

/** Register caller-defined Review execution for agents. */
export function registerReviewRunTool(
  pi: ExtensionAPI,
  options: Omit<RunReviewExecuteOptions, "events" | "parameters"> = {},
  profiles: readonly ReviewProfileSummary[] = [],
  ctx?: ExtensionContext,
): void {
  const spec = reviewRunSpecFor(profiles);
  declareToolOwner(spec.name, "supi-review");
  pi.registerTool({
    ...spec,
    description: reviewDescription(additionalSlotSnapshot(ctx)),
    promptSnippet,
    promptGuidelines: [...promptGuidelines],
    renderCall: renderRunCall,
    renderResult: renderRunResult,
    execute: makeRunReviewExecute({
      ...options,
      projectProfileIds: profiles.filter((profile) => !profile.unavailable).map(({ id }) => id),
      parameters: spec.parameters,
      events: pi.events,
    }),
  });
}
