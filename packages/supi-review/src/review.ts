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
import { discoverReviewProfiles } from "./profile-catalogue.ts";
import { registerReviewAuditTool } from "./tool/review_audit/register.ts";
import type { RunReviewExecuteOptions } from "./tool/review_run/execute.ts";
import { registerReviewRunTool } from "./tool/review_run/register.ts";

/** Internal testable options of the Review extension; omitted in ordinary registration. */
export interface ReviewExtensionOptions {
  /** Internal pilot measurement opt-in; omitted until the pilot is activated. */
  readonly pilot?: RunReviewExecuteOptions["pilot"];
}

/** Register the agent-owned Review surfaces. */
export default function reviewExtension(
  pi: ExtensionAPI,
  options: ReviewExtensionOptions = {},
): void {
  const auditStore = new LocalReviewAuditStore({
    agentDir: process.env.PI_CODING_AGENT_DIR || getAgentDir(),
  });
  const registry = registerAgentsCommand(pi);
  // Background Reviews are owned by the containing session; collection uses agent_result.
  const batchOwner = registerReviewBatchOwner(pi);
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
  registerReviewAuditTool(pi, auditStore);
  pi.on("session_start", async (_event, ctx) => {
    notifyIgnoredSupiProjectSettings(ctx);
    const trust = supiProjectTrust(ctx);
    const profiles = await discoverReviewProfiles(ctx.cwd, trust);
    registerReviewRunTool(
      pi,
      {
        localAuditStore: auditStore,
        registry,
        batchOwner,
        indicator,
        ...(options.pilot ? { pilot: options.pilot } : {}),
      },
      profiles,
    );
    syncCollectionTools(syncReviewAgentTools(pi, ctx.cwd, trust), ctx.cwd, trust);
  });
  registerAgentCleanupCommand(pi);
}
