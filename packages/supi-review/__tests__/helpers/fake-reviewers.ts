import { raceAgentRunStartup } from "@mrclrchtr/supi-agent-runtime/api";
import { vi } from "vitest";
import { reviewerIdentity } from "../../src/reviewer-models.ts";
import { REVIEWER_DEFAULT_THINKING_LEVEL } from "../../src/thinking.ts";
import type { Reviewers, RunReviewer } from "../../src/tool/review_run/reviewers.ts";
import type { ReviewModelSelection } from "../../src/types.ts";

/** Inspect real workflow assignments while supplying only the result fields each scenario needs. */
export function fakeReviewers(model: ReviewModelSelection) {
  const identity = reviewerIdentity(model, REVIEWER_DEFAULT_THINKING_LEVEL);
  const runReviewer = vi.fn<(...args: Parameters<RunReviewer>) => Promise<unknown>>(
    async ({ task }) => ({
      ...identity,
      kind: "success",
      reviewerExtensionSetStatus: "active",
      value: {
        summary: `Reviewed ${task.id}.`,
        findings: [],
        criteriaCoverage: { status: "complete" },
      },
    }),
  );
  const open = vi.fn<Reviewers["open"]>(async () => runReviewer as RunReviewer);
  return { forTask: () => identity, open, runReviewer };
}

/** Keep startup pending until the workflow forwards cancellation. */
export function pendingOpen(signal?: AbortSignal) {
  return raceAgentRunStartup(new Promise<RunReviewer>(() => {}), signal).result;
}
