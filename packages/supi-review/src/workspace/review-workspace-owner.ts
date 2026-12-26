import { AgentWorkspaceReleaseError } from "@mrclrchtr/supi-agent-runtime/workspace";
import type { ReviewSnapshot } from "../types.ts";
import {
  materializeReviewWorkspace,
  type ReviewWorkspace,
  type ReviewWorkspaceCleanupWarning,
  reviewWorkspaceCleanupWarning,
} from "./review-workspace.ts";

/** Outcome of preparing a Review inside its newly frozen Review Workspace. */
export type WorkspacePreparation<T> =
  | { kind: "prepared"; review: T }
  | { kind: "invalid"; reason: string; cause?: unknown };

function withWarning(reason: string, warning?: ReviewWorkspaceCleanupWarning): string {
  return warning
    ? `${reason} Review Workspace cleanup warning: ${warning.message} Recovery: ${warning.recoveryCommand}`
    : reason;
}

/**
 * Add a failed release to the error that ended the Review. The original error stays the `cause`,
 * and its name is kept so that a cancellation is still recognized as one.
 */
export function withReleaseWarning(
  error: unknown,
  warning?: ReviewWorkspaceCleanupWarning,
): unknown {
  if (!warning) return error;
  const reason = error instanceof Error ? error.message : String(error);
  const combined = new Error(withWarning(reason, warning), { cause: error });
  if (error instanceof Error) combined.name = error.name;
  return combined;
}

/** Only Review's own messages are safe to show; Git errors can contain private paths. */
function freezeFailureReason(error: unknown): string {
  return error instanceof Error && error.message.startsWith("Review Workspace ")
    ? error.message
    : "Could not create the Review Workspace.";
}

/**
 * Freeze a Review Workspace and own it while `prepare` runs. On success the prepared Review takes
 * over and must release it. Every failure or cancellation releases it here, so a preparation step
 * only throws its reason. Cancellation rejects; every other failure resolves as `invalid`.
 */
export async function prepareInReviewWorkspace<T>(
  snapshot: ReviewSnapshot,
  signal: AbortSignal | undefined,
  prepare: (workspace: ReviewWorkspace) => Promise<T>,
): Promise<WorkspacePreparation<T>> {
  let workspace: ReviewWorkspace;
  try {
    workspace = await materializeReviewWorkspace(snapshot, signal);
  } catch (error) {
    const unreleased = error instanceof AgentWorkspaceReleaseError ? error : undefined;
    const cause = unreleased ? unreleased.cause : error;
    const warning = unreleased && reviewWorkspaceCleanupWarning(unreleased.failure);
    if (signal?.aborted) throw withReleaseWarning(signal.reason, warning);
    return { kind: "invalid", reason: withWarning(freezeFailureReason(cause), warning), cause };
  }
  try {
    return { kind: "prepared", review: await prepare(workspace) };
  } catch (error) {
    const warning = await workspace.release();
    if (signal?.aborted) throw withReleaseWarning(signal.reason, warning);
    const reason = error instanceof Error ? error.message : String(error);
    return { kind: "invalid", reason: withWarning(reason, warning) };
  }
}
