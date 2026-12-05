import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import {
  registerAgentCleanupCommand,
  registerAgentsCommand,
} from "@mrclrchtr/supi-agent-runtime/api";
import {
  notifyIgnoredSupiProjectSettings,
  type SupiProjectTrust,
  supiProjectTrust,
} from "@mrclrchtr/supi-core/config";
import { LocalReviewAuditStore } from "./audit/local-review-audit-store.ts";
import { registerReviewBatchOwner } from "./background/owner.ts";
import {
  REVIEW_CONFIG_SECTION,
  type ReviewAvailabilityConfig,
  registerReviewSettings,
  syncReviewAgentTools,
} from "./config.ts";
import { registerReviewIndicator } from "./indicator/review-indicator.ts";
import { ReviewArtifactStore } from "./session/review-artifact-store.ts";
import { registerReviewAuditTool } from "./tool/review_audit/register.ts";
import { registerReviewOutputTool } from "./tool/review_output/register.ts";
import { registerReviewRunTool } from "./tool/review_run/register.ts";

/** Register the agent-owned Review surfaces. */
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
  const syncCollectionTools = (
    config: ReviewAvailabilityConfig,
    cwd: string,
    trust: SupiProjectTrust,
  ) => {
    const owner = batchOwner();
    // Batches created by an older bundled runtime copy may lack this control.
    if (typeof owner?.setCollectionToolsActive === "function")
      owner.setCollectionToolsActive(config.agentToolEnabled, {
        section: REVIEW_CONFIG_SECTION,
        key: "agentToolEnabled",
        cwd,
        trust,
      });
  };
  const indicator = registerReviewIndicator(pi, batchOwner);
  registerReviewSettings(pi, undefined, (config, cwd, trust) => {
    syncCollectionTools(config, cwd, trust);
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
  pi.on("session_start", (_event, ctx) => {
    notifyIgnoredSupiProjectSettings(ctx);
    const trust = supiProjectTrust(ctx);
    syncCollectionTools(syncReviewAgentTools(pi, ctx.cwd, trust), ctx.cwd, trust);
  });
  registerAgentCleanupCommand(pi);
}
