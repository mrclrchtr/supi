import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { branchHasReviewAnchor } from "../comparison/members.ts";
import { resolveReviewConfig } from "../config.ts";
import { readActiveBranch } from "../session-boundary.ts";

type FeedbackSettingsContext = Pick<ExtensionContext, "cwd" | "isProjectTrusted">;
type FeedbackContext = FeedbackSettingsContext & Pick<ExtensionContext, "sessionManager">;

/**
 * Whether the live Review settings permit Finding Assessments: both Agent tools and the Review
 * pilot must be on. Resolved at the point of use so a live setting change applies immediately.
 */
export function reviewFeedbackEnabled(ctx: FeedbackSettingsContext | undefined): boolean {
  if (!ctx) return false;
  const config = resolveReviewConfig(ctx).config;
  return config.agentToolEnabled && config.pilotEnabled;
}

/**
 * Whether the active session may request or record Finding Assessments for one measured Review:
 * both Review settings are on, the Review has an identity, and the active branch carries the
 * Review's pilot anchor.
 */
export function reviewFeedbackAvailable(
  ctx: FeedbackContext | undefined,
  executionId: string | undefined,
): boolean {
  return (
    executionId !== undefined &&
    reviewFeedbackEnabled(ctx) &&
    branchHasReviewAnchor(readActiveBranch(ctx), executionId)
  );
}
