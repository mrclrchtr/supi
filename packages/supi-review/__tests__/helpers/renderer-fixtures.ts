import { type CaptureInput, captureToolRow } from "@mrclrchtr/supi-core/renderer-capture";
import { withOfflineRenderer } from "@mrclrchtr/supi-test-utils/renderer";
import reviewExtension from "../../src/extension.ts";
import type { BackgroundStartDetails } from "../../src/tool/review_run/result.ts";

type View = Pick<CaptureInput, "format" | "width" | "expanded">;

/** A background receipt with different assignments for two profiles. */
export const reviewRunFixtures = {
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
