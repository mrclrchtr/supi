import { type CaptureInput, captureToolRow } from "@mrclrchtr/supi-core/renderer-capture";
import { withOfflineRenderer } from "@mrclrchtr/supi-test-utils/renderer";
import { createCodemodeCompactRenderers } from "../../src/codemode-compact.ts";
import { BatchHistory } from "../../src/tool/bash_batch/status.ts";

type View = Pick<CaptureInput, "format" | "width" | "expanded">;

function batchFixture(failed: boolean, running = false) {
  return (view: View) =>
    withOfflineRenderer("codemode", [], (frame) => {
      const commands = ["git status --short", "pnpm typecheck:ai"];
      const args = JSON.stringify({ commands });
      const history = new BatchHistory();
      const id = "demo/1";
      history.remember(id, commands, {
        results: commands.map((_, index) => ({
          index,
          status: "executed",
          exit_code: failed && index === 1 ? 7 : 0,
        })),
      });
      return captureToolRow({
        ...frame,
        ...view,
        renderers: createCodemodeCompactRenderers(frame.renderers, history),
        running: running ? { elapsedMs: 2400 } : undefined,
        selection: {
          toolName: "codemode",
          toolCallId: "demo",
          isError: false,
          durationMs: 1560,
          args: {
            code: `// Check workspace and types\nconst batch = await tools.bash_batch(${args});\nreturn batch.results.every(item => item.exit_code === 0) ? "Checks passed" : "Check failed";`,
          },
          result: {
            content: [{ type: "text", text: failed ? "Check failed" : "Checks passed" }],
            details: { calls: [{ id, name: "bash_batch", args, status: "ok", durationMs: 1520 }] },
          },
        },
      });
    });
}

/** Offline examples shared by renderer tests, the preview CLI and the README recorder. */
export const codemodeFixtures = {
  success: batchFixture(false),
  "batch-failure": batchFixture(true),
  running: batchFixture(false, true),
};
