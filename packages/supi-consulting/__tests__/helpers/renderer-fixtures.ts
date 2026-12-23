import { type CaptureInput, captureToolRow } from "@mrclrchtr/supi-core/renderer-capture";
import { withOfflineRenderer } from "@mrclrchtr/supi-test-utils/renderer";
import { ConversationHandleStore } from "../../src/conversation/handles.ts";
import { registerConsultingRunTool } from "../../src/tool/consulting_run/register.ts";
import { buildFollowUpFailure } from "../../src/tool/consulting_run/result.ts";

type View = Pick<CaptureInput, "format" | "width" | "expanded">;

const model = "gemini-4-hydrogen-low";
const agent = "antigravity";
const availability = {
  status: "available",
  agent,
  agentVersion: "demo",
  catalogue: [model],
} as const;

/** A failed continuation using an offline catalogue, without discovering or launching an agent. */
export const consultingRunFixtures = {
  failure: (view: View) =>
    withOfflineRenderer(
      "consulting_run",
      [
        (pi) =>
          registerConsultingRunTool({
            pi,
            availability,
            handles: new ConversationHandleStore(),
            adapter: {
              identity: agent,
              consultationWorkspace: "/demo",
              discover: async () => availability,
              execute: async () => {
                throw new Error("Offline preview cannot run a consultation");
              },
            },
          }),
      ],
      (frame) => {
        const handle = "consult_demo";
        const result = buildFollowUpFailure(
          {
            agent,
            model,
            handle,
            agentVersion: availability.agentVersion,
            continuation: "demo",
            canonicalWorkingDirectory: frame.cwd,
            workspaceAccess: true,
            status: "active",
          },
          new Error("The Consultation timed out."),
        );
        return captureToolRow({
          ...frame,
          ...view,
          selection: {
            toolName: "consulting_run",
            toolCallId: "demo",
            isError: result.isError,
            args: { continue: { handle }, prompt: "Check the proposed fix." },
            result,
          },
        });
      },
    ),
};
