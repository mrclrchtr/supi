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
  | {
      kind: "invalid";
      reason: string;
      cause?: unknown;
      /** Set when the workspace was left in place. */
      cleanupWarning?: ReviewWorkspaceCleanupWarning;
    };

/**
 * The error that ended a Review whose workspace could not be released. The message carries the
 * recovery command; `cause` is the original error, whose name is kept so that a cancellation is
 * still recognized as one.
 */
export class UnreleasedReviewWorkspaceError extends Error {
  readonly cleanupWarning: ReviewWorkspaceCleanupWarning;

  constructor(error: unknown, cleanupWarning: ReviewWorkspaceCleanupWarning) {
    const reason = error instanceof Error ? error.message : String(error);
    super(`${reason} ${releaseWarningText(cleanupWarning)}`, { cause: error });
    if (error instanceof Error) this.name = error.name;
    this.cleanupWarning = cleanupWarning;
  }
}

/** One-line warning with the recovery command. Never truncate it: a cut command is unusable. */
export function releaseWarningText(warning: ReviewWorkspaceCleanupWarning): string {
  return `Review Workspace release warning: ${warning.message} Recovery: ${warning.recoveryCommand}`;
}

/** Add a failed release, if any, to the error that ended the Review. */
export function withReleaseWarning(
  error: unknown,
  warning?: ReviewWorkspaceCleanupWarning,
): unknown {
  return warning ? new UnreleasedReviewWorkspaceError(error, warning) : error;
}

/** Only Review's own messages are safe to show; Git errors can contain private paths. */
function freezeFailureReason(error: unknown): string {
  return error instanceof Error && error.message.startsWith("Review Workspace ")
    ? error.message
    : "Could not create the Review Workspace.";
}

/** Cancellation rejects; every other failure becomes an `invalid` outcome. */
function endPreparation(input: {
  readonly signal: AbortSignal | undefined;
  readonly reason: string;
  readonly cause: unknown;
  readonly cleanupWarning: ReviewWorkspaceCleanupWarning | undefined;
}) {
  const { signal, reason, cause, cleanupWarning } = input;
  if (signal?.aborted) throw withReleaseWarning(signal.reason, cleanupWarning);
  return {
    kind: "invalid" as const,
    reason,
    cause,
    ...(cleanupWarning ? { cleanupWarning } : {}),
  };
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
    const cleanupWarning = unreleased && reviewWorkspaceCleanupWarning(unreleased.failure);
    return endPreparation({ signal, reason: freezeFailureReason(cause), cause, cleanupWarning });
  }
  try {
    return { kind: "prepared", review: await prepare(workspace) };
  } catch (cause) {
    const cleanupWarning = await workspace.release();
    const reason = cause instanceof Error ? cause.message : String(cause);
    return endPreparation({ signal, reason, cause, cleanupWarning });
  }
}
