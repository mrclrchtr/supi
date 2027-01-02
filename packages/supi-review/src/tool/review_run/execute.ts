import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { resolveReviewConfig } from "../../config.ts";
import { reviewFeedbackAvailable } from "../../feedback/availability.ts";
import type { ReviewIndicatorRun } from "../../indicator/review-indicator.ts";
import { readActiveBranch } from "../../session-boundary.ts";
import type { ReviewBatchDetails, ReviewInput, ReviewScope } from "../../types.ts";
import { withReleaseWarning } from "../../workspace/review-workspace-owner.ts";
import {
  additionalReview,
  planSecondOpinions,
  startSecondOpinions,
  supportsBackgroundReview,
} from "./additional.ts";
import { type ReviewStart, startReview } from "./continuation.ts";
import {
  type RunReviewExecuteOptions,
  type ToolContext,
  type ToolExecute,
  withIgnoredSettingsNote,
  withSelection,
} from "./execute-support.ts";
import type { ReviewExecutionUpdate } from "./execution.ts";
import { parseRunReviewToolInput, type ReviewRunMode } from "./input-schema.ts";
import { buildBackgroundStartResult, buildRunResult } from "./result.ts";
import { resumeInfo } from "./resume-info.ts";
import { reviewProgressOutput } from "./structured.ts";
import type { RunReviewInput } from "./workflow.ts";

export type { RunReviewExecuteOptions } from "./execute-support.ts";

/**
 * Default Review mode: background where the session can deliver a Completion Notice (TUI, RPC),
 * foreground in print and JSON mode, which end after the prompt.
 */
function defaultReviewRunMode(ctx: ToolContext): ReviewRunMode {
  return supportsBackgroundReview(ctx) ? "background" : "foreground";
}

function reviewProgress(input: { review: ReviewInput; scope: ReviewScope }) {
  const { review, scope } = input;
  return {
    completedCount: 0,
    totalCount: review.tasks.length,
    ...(review.sharedContext ? { sharedContext: review.sharedContext } : {}),
    ...(scope.paths?.length ? { scope } : {}),
    tasks: review.tasks,
    taskIds: review.tasks.map((task) => task.id),
  };
}

function makeForegroundUpdate(
  input: { review: ReviewInput; scope: ReviewScope },
  request: RunReviewInput,
  run: ReviewIndicatorRun | undefined,
  onUpdate: ((result: Parameters<ReviewExecutionUpdate>[0]) => void) | undefined,
): ReviewExecutionUpdate {
  const receipt = resumeInfo(request);
  const wrapped: ReviewExecutionUpdate = (result) => {
    run?.update(result.details);
    if (onUpdate) {
      const update = {
        ...result,
        details: { ...result.details, ...receipt },
        structuredContent: reviewProgressOutput(input.review.tasks, result.details),
      };
      onUpdate(update);
    }
  };
  wrapped({
    content: [{ type: "text", text: "Starting review…" }],
    details: reviewProgress(input),
  });
  return wrapped;
}

async function runForegroundReview(
  input: ReviewStart & {
    readonly ignoredProjectKeys: readonly string[];
    readonly onUpdate?: (result: Parameters<ReviewExecutionUpdate>[0]) => void;
  },
): Promise<AgentToolResult<unknown>> {
  const { options, config, ctx, ignoredProjectKeys, onUpdate } = input;
  let run: ReviewIndicatorRun | undefined;
  let cleanupWarning: ReviewBatchDetails["cleanupWarning"];
  try {
    const { deliver, handle } = await startReview({
      ...input,
      foregroundUpdate(selection, request) {
        if (ctx.hasUI) run = options.indicator?.startForeground(ctx, selection.review.tasks.length);
        return makeForegroundUpdate(selection, request, run, onUpdate);
      },
    });
    const outcome = await handle.result;
    if (!outcome) throw handle.failure();
    cleanupWarning = outcome.details.cleanupWarning;
    const storedResults = deliver();
    const built = buildRunResult(outcome, config.postReviewPolicy, ctx.cwd, {
      feedbackAvailable: reviewFeedbackAvailable(ctx, outcome.details.executionId),
      branch: readActiveBranch(ctx),
      storedResults,
    });
    return withIgnoredSettingsNote(built, ignoredProjectKeys);
  } catch (error) {
    throw withReleaseWarning(error, cleanupWarning);
  } finally {
    run?.end();
  }
}

/** Factory for the review_run execute function; Reviews appear in the Review Indicator. */
export function makeRunReviewExecute(options: RunReviewExecuteOptions = {}): ToolExecute {
  // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
  return async (callId, params, signal, onUpdate, ctx) => {
    const parsed = parseRunReviewToolInput(params, options.parameters);
    const { config, ignoredProjectKeys } = resolveReviewConfig(ctx);
    if (parsed.resumeId && !ctx.isProjectTrusted())
      throw new Error("Resume requires a trusted project. Check /trust before retrying.");
    const plans = planSecondOpinions(parsed, config, ctx);
    const additional = additionalReview(parsed, config);
    const executeOptions = withSelection(options, parsed.selectedSlots);
    const owner = options.batchOwner?.();
    if (!owner) throw new Error("The Review session is closed.");
    const common = { parsed, callId, owner, config, ignoredProjectKeys, signal, ctx };
    if (plans || additional || (parsed.mode ?? defaultReviewRunMode(ctx)) === "background") {
      const launchGroup = plans && { pending: true };
      const primary = await startReview({
        mode: "background",
        ...common,
        launchGroup,
        options: executeOptions,
        config: additional?.config ?? config,
        secondOpinion: additional?.policy,
      });
      const extras =
        plans &&
        (await startSecondOpinions(plans, primary.review.pilot?.executionId, signal, (slot) =>
          startReview({ ...common, ...slot, options, launchGroup, mode: "background" }),
        ));
      if (launchGroup) launchGroup.pending = false;
      return withIgnoredSettingsNote(
        buildBackgroundStartResult(primary.handle, primary.review, extras),
        ignoredProjectKeys,
      );
    }
    const update = onUpdate as Parameters<typeof runForegroundReview>[0]["onUpdate"];
    return runForegroundReview({
      ...common,
      options: executeOptions,
      mode: "foreground",
      onUpdate: update,
    });
  };
}
