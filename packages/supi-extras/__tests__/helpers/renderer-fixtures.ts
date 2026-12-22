import { type CaptureInput, captureToolRow } from "@mrclrchtr/supi-core/renderer-capture";
import { withOfflineRenderer } from "@mrclrchtr/supi-test-utils/renderer";
import bashCompact from "../../src/bash-compact.ts";

type View = Pick<CaptureInput, "format" | "width" | "expanded">;

function landFixture(running: boolean) {
  return (view: View) =>
    withOfflineRenderer("bash", [bashCompact], (frame) =>
      captureToolRow({
        ...frame,
        ...view,
        running: running ? { elapsedMs: 2400 } : undefined,
        selection: {
          toolName: "bash",
          toolCallId: "demo",
          isError: false,
          durationMs: 3520,
          args: { command: "pnpm exec devkit land --jsonl --compact --expect 1" },
          result: {
            content: [
              {
                type: "text",
                text: `${JSON.stringify({
                  v: 1,
                  type: "result",
                  outcome: "landed",
                  commit: "a".repeat(40),
                })}\n`,
              },
            ],
          },
        },
      }),
    );
}

/** Simulated Land frames; neither the preview nor the tests run Git commands. */
export const bashFixtures = { success: landFixture(false), running: landFixture(true) };
