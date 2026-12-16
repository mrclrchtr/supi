import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";
import { recordReviewFeedback } from "../../feedback/assessments.ts";
import { reviewFeedbackEnabled } from "../../feedback/availability.ts";
import type { PiSessionBoundary } from "../../session-boundary.ts";
import { type ReviewFeedbackParams, reviewFeedbackParameters } from "./input.ts";
import { buildReviewFeedbackResult } from "./result.ts";

type FeedbackToolContext = Pick<ExtensionContext, "model" | "cwd" | "isProjectTrusted">;

function assessingModelId(ctx?: FeedbackToolContext): string | undefined {
  const model = ctx?.model;
  if (!model || typeof model.provider !== "string" || typeof model.id !== "string") {
    return undefined;
  }
  return model.provider && model.id ? `${model.provider}/${model.id}` : undefined;
}

/** Record one combined batch of Finding Assessments for a complete Review report. */
export function executeReviewFeedback(session: PiSessionBoundary) {
  // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
  return async (
    _toolCallId: string,
    rawParams: unknown,
    _signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: FeedbackToolContext,
  ) => {
    if (!Value.Check(reviewFeedbackParameters, rawParams)) {
      throw new Error("Invalid review feedback input.");
    }
    const params = rawParams as ReviewFeedbackParams;
    const modelId = assessingModelId(ctx);
    const outcome = recordReviewFeedback({
      session,
      executionId: params.executionId,
      assessments: params.assessments,
      feedbackEnabled: reviewFeedbackEnabled(ctx),
      ...(modelId ? { assessingModelId: modelId } : {}),
    });
    return buildReviewFeedbackResult(outcome);
  };
}
