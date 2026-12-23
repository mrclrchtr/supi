import { type CaptureInput, captureToolRow } from "@mrclrchtr/supi-core/renderer-capture";
import { withOfflineRenderer } from "@mrclrchtr/supi-test-utils/renderer";
import agentExtension from "../../src/extension.ts";
import type { BatchTaskResult } from "../../src/tool/agent_run/batch-types.ts";
import { AGENT_COMPLETION_MESSAGE_TYPE } from "../../src/tool/names.ts";

type View = Pick<CaptureInput, "format" | "width" | "expanded">;

const completed: BatchTaskResult = {
  taskId: "lookup",
  profileId: "explore",
  conversationId: "demo-1",
  conversationLabel: "Find callers",
  status: "completed",
  turns: 2,
  toolUses: 1,
  modelId: "demo/explorer",
  thinkingLevel: "high",
  finalTextFull: "Found two callers.\nBoth use the same parser.",
  humanTruncated: false,
  modelTruncated: false,
};

function preview(toolName: "agent_run" | "agent_result") {
  const collecting = toolName === "agent_result";
  return (view: View) =>
    withOfflineRenderer(toolName, [agentExtension], (frame) =>
      captureToolRow({
        ...frame,
        ...view,
        selection: {
          toolName,
          toolCallId: "demo",
          isError: false,
          args: collecting
            ? { batchId: "demo-batch" }
            : {
                tasks: [
                  {
                    id: "lookup",
                    new: { profile: "explore" },
                    instructions: "Find callers of the parser.",
                  },
                ],
                mode: "foreground",
              },
          result: {
            content: [],
            details: {
              tasks: [completed],
              ...(collecting
                ? {
                    batchId: "demo-batch",
                    runBatchOwner: AGENT_COMPLETION_MESSAGE_TYPE,
                    complete: false,
                    pending: [
                      {
                        taskId: "audit",
                        profileId: "general",
                        status: "running",
                        modelId: "demo/analyst",
                      },
                    ],
                  }
                : {}),
            },
          },
        },
      }),
    );
}

/** Foreground result with a multi-line answer. */
export const agentRunFixtures = { success: preview("agent_run") };

/** Collection routed to the delegation owner without starting a batch. */
export const agentResultFixtures = { pending: preview("agent_result") };
