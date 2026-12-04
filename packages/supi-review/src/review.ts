import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import { Box } from "@earendil-works/pi-tui";
import {
  registerAgentCleanupCommand,
  registerAgentsCommand,
} from "@mrclrchtr/supi-agent-runtime/api";
import { LocalReviewAuditStore } from "./audit/local-review-audit-store.ts";
import { registerReviewBatchOwner } from "./background/owner.ts";
import {
  REVIEW_CONFIG_SECTION,
  registerReviewSettings,
  syncReviewAgentTools,
  type TrustExemptReviewConfig,
} from "./config.ts";
import { registerReviewIndicator } from "./indicator/review-indicator.ts";
import { ReviewArtifactStore } from "./session/review-artifact-store.ts";
import { registerReviewAuditTool } from "./tool/review_audit/register.ts";
import { registerReviewOutputTool } from "./tool/review_output/register.ts";
import { registerReviewRunTool } from "./tool/review_run/register.ts";
import { renderRunResult } from "./tool/review_run/render.ts";
import { runReviewCommand } from "./tui/review-command.ts";

/** Register the interactive and agent-owned Review surfaces. */
export default function reviewExtension(pi: ExtensionAPI): void {
  const artifactStore = new ReviewArtifactStore();
  const auditStore = new LocalReviewAuditStore({
    agentDir: process.env.PI_CODING_AGENT_DIR || getAgentDir(),
  });
  const registry = registerAgentsCommand(pi);
  // Background Reviews are owned by the containing session; collection uses agent_result.
  const batchOwner = registerReviewBatchOwner(pi, artifactStore);
  // agent_result and agent_cancel follow the Agent tools setting; another owner, such as Agent,
  // keeps them active when it needs them.
  const syncCollectionTools = (config: TrustExemptReviewConfig, cwd: string) => {
    const owner = batchOwner();
    // Batches created by an older bundled runtime copy may lack this control.
    if (typeof owner?.setCollectionToolsActive === "function")
      owner.setCollectionToolsActive(config.agentToolEnabled, {
        section: REVIEW_CONFIG_SECTION,
        key: "agentToolEnabled",
        cwd,
      });
  };
  const indicator = registerReviewIndicator(pi, batchOwner);
  registerReviewSettings(pi, undefined, (config, cwd) => {
    syncCollectionTools(config, cwd);
    indicator.setEnabled(config.footerIndicator);
  });
  registerReviewOutputTool(pi, artifactStore);
  registerReviewRunTool(pi, artifactStore, {
    localAuditStore: auditStore,
    registry,
    batchOwner,
    indicator,
  });
  registerReviewAuditTool(pi, auditStore);
  pi.on("session_start", (_event, ctx) =>
    syncCollectionTools(syncReviewAgentTools(pi, ctx.cwd), ctx.cwd),
  );
  registerAgentCleanupCommand(pi);

  pi.registerMessageRenderer("supi-review", (message, options, theme) => {
    const result = renderRunResult(
      {
        content: [{ type: "text" as const, text: message.content as string }],
        details: message.details,
      },
      { ...options, isPartial: false },
      theme,
    );
    const box = new Box(options.outputPad, 0, undefined);
    box.addChild(result);
    return box;
  });

  pi.registerCommand("supi-review", {
    description: "Run one or more caller-defined Inspection-only review tasks",
    handler: async (_args, ctx) =>
      runReviewCommand(ctx, { pi, artifactStore, auditStore, registry, indicator }),
  });
}
