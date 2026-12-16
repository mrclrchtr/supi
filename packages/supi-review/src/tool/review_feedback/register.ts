import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import type { PiSessionBoundary } from "../../session-boundary.ts";
import { executeReviewFeedback } from "./execute.ts";
import { promptGuidelines, promptSnippet, toolDescription } from "./guidance.ts";
import { renderFeedbackCall, renderFeedbackResult } from "./render.ts";
import { reviewFeedbackSpec } from "./spec.ts";

/** Register the containing Agent's Finding Assessment tool (inactive until the pilot is on). */
export function registerReviewFeedbackTool(pi: ExtensionAPI, session: PiSessionBoundary): void {
  declareToolOwner(reviewFeedbackSpec.name, "supi-review");
  pi.registerTool({
    ...reviewFeedbackSpec,
    description: toolDescription,
    promptSnippet,
    promptGuidelines: [...promptGuidelines],
    renderCall: renderFeedbackCall,
    renderResult: renderFeedbackResult,
    execute: executeReviewFeedback(session),
  });
}
