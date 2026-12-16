import { validateReviewScope } from "../../review-scope.ts";
import type { ReviewScope, ReviewSnapshot } from "../../types.ts";
import {
  materializeReviewWorkspace,
  type ReviewWorkspace,
} from "../../workspace/review-workspace.ts";

function workspaceFailureReason(error: unknown): string {
  if (error instanceof Error && error.message.startsWith("Review Workspace ")) {
    return error.message;
  }
  return "Could not create the Review Workspace.";
}

type MaterializedReviewWorkspace =
  | { kind: "ready"; workspace: ReviewWorkspace }
  | { kind: "invalid"; reason: string; cause?: unknown };

/** Materialize the frozen after state and validate its batch Review Scope before fan-out. */
export async function materializeReviewWorkspaceWithScope(
  snapshot: ReviewSnapshot,
  scope: ReviewScope,
  signal?: AbortSignal,
): Promise<MaterializedReviewWorkspace> {
  let workspace: ReviewWorkspace;
  try {
    workspace = await materializeReviewWorkspace(snapshot, signal);
  } catch (error) {
    signal?.throwIfAborted();
    return { kind: "invalid", reason: workspaceFailureReason(error), cause: error };
  }
  try {
    await validateReviewScope(snapshot, workspace.cwd, scope, signal);
  } catch (error) {
    const cleanupWarning = await workspace.cleanup();
    signal?.throwIfAborted();
    const reason = error instanceof Error ? error.message : "Could not validate the Review Scope.";
    return {
      kind: "invalid",
      reason: cleanupWarning
        ? `${reason} Review Workspace cleanup warning: ${cleanupWarning.message} Recovery: ${cleanupWarning.recoveryCommand}`
        : reason,
    };
  }
  return { kind: "ready", workspace };
}
