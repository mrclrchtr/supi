import {
  type ExtensionAPI,
  type ExtensionContext,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import {
  registerAgentCleanupCommand,
  registerAgentsCommand,
} from "@mrclrchtr/supi-agent-runtime/api";
import {
  notifyIgnoredSupiProjectSettings,
  type SupiProjectTrust,
  supiProjectTrust,
} from "@mrclrchtr/supi-core/config";
import { setToolsActive } from "@mrclrchtr/supi-core/session";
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
import { createPiSessionBoundary } from "./session-boundary.ts";
import { registerReviewAuditTool } from "./tool/review_audit/register.ts";
import { registerReviewFeedbackTool } from "./tool/review_feedback/register.ts";
import { ReviewFollowUpClaims } from "./tool/review_run/follow-up.ts";
import { registerReviewRunTool } from "./tool/review_run/register.ts";

/** Internal testable options of the Review extension; omitted in ordinary registration. */
export interface ReviewExtensionOptions {
  /** Internal test clock for pilot measurement; omitted in ordinary registration. */
  readonly pilotClock?: () => number;
}

/** Register the agent-owned Review surfaces. */
export default function reviewExtension(
  pi: ExtensionAPI,
  options: ReviewExtensionOptions = {},
): void {
  const auditStore = new LocalReviewAuditStore({
    agentDir: process.env.PI_CODING_AGENT_DIR || getAgentDir(),
  });
  let activeContext: Pick<ExtensionContext, "sessionManager"> | undefined;
  pi.on("session_start", (_event, ctx) => {
    activeContext = ctx;
  });
  const pilotSession = createPiSessionBoundary(pi, () => activeContext);
  const followUpClaims = new ReviewFollowUpClaims();
  pi.on("turn_end", (_event, ctx) =>
    followUpClaims.reconcile(ctx.sessionManager.getBranch(), true),
  );
  pi.on("session_tree", (_event, ctx) =>
    followUpClaims.reconcile(ctx.sessionManager.getBranch(), true),
  );
  let refreshPilotGuidance: ((enabled: boolean) => void) | undefined;
  pi.on("session_shutdown", () => {
    refreshPilotGuidance = undefined;
    activeContext = undefined;
    followUpClaims.clear();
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
  registerReviewSettings(pi, (config, cwd, trust) => {
    syncCollectionTools(config, cwd, trust);
    refreshPilotGuidance?.(config.pilotEnabled);
    indicator.setEnabled(config.footerIndicator);
  });
  registerReviewAuditTool(pi, auditStore);
  registerReviewFeedbackTool(pi, pilotSession);
  pi.on("session_start", async (_event, ctx) => {
    notifyIgnoredSupiProjectSettings(ctx);
    const trust = supiProjectTrust(ctx);
    const profiles = await discoverReviewProfiles(ctx.cwd, trust);
    const registerRun = () =>
      registerReviewRunTool(
        pi,
        {
          localAuditStore: auditStore,
          registry,
          batchOwner,
          indicator,
          pilot: {
            session: pilotSession,
            ...(options.pilotClock ? { now: options.pilotClock } : {}),
          },
          followUpClaims,
        },
        profiles,
        ctx,
      );
    registerRun();
    const config = syncReviewAgentTools(pi, ctx.cwd, trust);
    syncCollectionTools(config, ctx.cwd, trust);
    let pilotEnabled = config.pilotEnabled;
    refreshPilotGuidance = (enabled) => {
      // Slot settings can change without toggling the pilot.
      if (!enabled && !pilotEnabled) return;
      // Dynamic registration can reactivate every --tools match, including disabled tools.
      const active = new Set(pi.getActiveTools());
      registerRun();
      const reactivated = pi.getActiveTools().filter((name) => !active.has(name));
      setToolsActive(pi, reactivated, false);
      pilotEnabled = enabled;
    };
  });
  registerAgentCleanupCommand(pi);
}
