import { type CaptureInput, captureToolRow } from "@mrclrchtr/supi-core/renderer-capture";
import { withOfflineRenderer } from "@mrclrchtr/supi-test-utils/renderer";
import reviewExtension from "../../src/extension.ts";
import type { ReviewStoredTaskResult } from "../../src/tool/review_run/checkpoint-types.ts";
import type { BackgroundStartDetails } from "../../src/tool/review_run/result.ts";
import type { ReviewBatchDetails } from "../../src/types.ts";
import { completedResult, stateReview } from "./review-fixtures.ts";

type View = Pick<CaptureInput, "format" | "width" | "expanded">;

function verificationPreview(toolName: "review_run" | "agent_result", view: View) {
  return withOfflineRenderer(toolName, [reviewExtension], (frame) => {
    const state = completedResult(stateReview.results[0]);
    const { verdict: _verdict, ...base } = state;
    const fixes: ReviewStoredTaskResult = {
      ...base,
      taskId: "fixes",
      mode: "change",
      assessment: "verification",
      outcome: "verified",
      matchesCommit: true,
      conversationId: "review-00000000-0000-4000-8000-000000000001",
      coverage: {
        status: "complete",
        checked: "Parser and direct callers",
        excluded: "External plugins",
      },
      reconciliation: [],
      obligations: [],
      accepted: [],
      reopened: [],
    };
    const tasks = [
      ...stateReview.review.tasks,
      { id: "fixes", mode: "change" as const, instructions: "Check parser fixes." },
    ];
    const details: ReviewBatchDetails = {
      ...stateReview,
      review: { tasks },
      results: [{ ...state, conversationId: "review-00000000-0000-4000-8000-000000000002" }, fixes],
      ...(toolName === "agent_result" && {
        delivery: [{ taskId: "fixes", status: "repeat" as const }],
      }),
    };
    return captureToolRow({
      ...frame,
      ...view,
      selection: {
        toolName,
        toolCallId: "demo",
        isError: false,
        args:
          toolName === "agent_result" ? { batchId: "demo-review" } : { mode: "foreground", tasks },
        result: { content: [], details },
      },
    });
  });
}

/** Repeated review collection through the shared agent_result renderer. */
export const reviewCollectionFixtures = {
  verification: (view: View) => verificationPreview("agent_result", view),
};

/** Completed mixed assessments and a background receipt with different assignments. */
export const reviewRunFixtures = {
  verification: (view: View) => verificationPreview("review_run", view),
  mixed: (view: View) =>
    withOfflineRenderer("review_run", [reviewExtension], (frame) => {
      const tasks = ["spec", "states"].map((profile) => ({
        id: profile,
        profile,
        mode: "change" as const,
      }));
      const details: BackgroundStartDetails = {
        mode: "background",
        batchId: "demo-review",
        targetTitle: "Current filesystem",
        tasks: tasks.map(({ id, mode }) => ({ taskId: id, mode, status: "running" })),
        reviewerModels: { spec: "demo/checker", states: "demo/analyst" },
      };
      return captureToolRow({
        ...frame,
        ...view,
        selection: {
          toolName: "review_run",
          toolCallId: "demo",
          isError: false,
          args: { mode: "background", tasks },
          result: { content: [], details },
        },
      });
    }),
};
