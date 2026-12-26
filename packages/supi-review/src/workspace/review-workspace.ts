import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AgentWorkspaceError,
  type AgentWorkspaceErrorCode,
  type AgentWorkspaceReceipt,
  AgentWorkspaceReleaseError,
  type AgentWorkspaceReleaseFailure,
  createDisposableWorkspace,
  type DisposableAgentWorkspace,
} from "@mrclrchtr/supi-agent-runtime/workspace";
import { readReviewDiff } from "../git.ts";
import { runGit, runGitBuffer } from "../git-command.ts";
import { indexPatchLines, type ReviewTargetDiffFile } from "../target/diff.ts";
import type { ReviewSnapshot, ReviewWorkspaceReceipt } from "../types.ts";

const TARGET_DIFF_FILE = "target.diff";

/** Parent-facing warning retained when a disposable Review Workspace cannot be removed. */
export interface ReviewWorkspaceCleanupWarning {
  workspacePath: string;
  message: string;
  recoveryCommand: string;
}

/** A materialized, registered Git worktree for one review batch. */
export interface ReviewWorkspace {
  cwd: string;
  receipt: ReviewWorkspaceReceipt;
  /** Whether the verified after state equals the captured commit before bootstrap. */
  matchesCommit: boolean;
  /** Present when the target has a before commit and at least one changed path. */
  targetDiff?: ReviewTargetDiffFile;
  /** Remove the workspace once; a failure is reported only by the first call. */
  release(): Promise<ReviewWorkspaceCleanupWarning | undefined>;
}

/** Parent-facing warning for a Review Workspace that could not be released. */
export function reviewWorkspaceCleanupWarning(
  failure: AgentWorkspaceReleaseFailure,
): ReviewWorkspaceCleanupWarning {
  return {
    workspacePath: failure.workspacePath,
    // /supi-agent-cleanup leaves workspaces of a running owner alone, so it applies only
    // after this Pi session ends; the recovery command works immediately.
    message:
      "Review Workspace cleanup failed; completed review findings remain valid. Run the recovery command now, or /supi-agent-cleanup after this Pi session ends.",
    recoveryCommand: failure.recoveryCommand,
  };
}

function workspaceHead(snapshot: ReviewSnapshot): string {
  if (snapshot.target.includeUncommittedChanges) {
    if (!snapshot.target.fromCommit)
      throw new Error("Filesystem Review Target has no freeze base.");
    return snapshot.target.fromCommit;
  }
  return snapshot.target.toCommit;
}

function workspaceSnapshot(snapshot: ReviewSnapshot, cwd: string): ReviewSnapshot {
  return { ...snapshot, repositoryRoot: cwd };
}

/** Keep the Review-specific failure text that parent-facing results already show. */
const FREEZE_FAILURES: Partial<Record<AgentWorkspaceErrorCode, string>> = {
  "patch-mismatch": "The review target changed before its Review Workspace was frozen.",
  "unexpected-head": "Review Workspace checked out an unexpected commit.",
  "not-clean": "Review Workspace was not clean after checkout.",
  "hash-mismatch": "Review Workspace does not match the pinned target patch.",
};

function reviewFreezeError(error: unknown): unknown {
  if (error instanceof AgentWorkspaceReleaseError)
    return new AgentWorkspaceReleaseError(reviewFreezeError(error.cause), error.failure);
  if (!(error instanceof AgentWorkspaceError)) return error;
  const message = FREEZE_FAILURES[error.code];
  return message ? new Error(message) : error;
}

function reviewReceipt(
  snapshot: ReviewSnapshot,
  receipt: AgentWorkspaceReceipt,
): ReviewWorkspaceReceipt {
  return {
    status: "verified",
    ...(snapshot.target.fromCommit ? { fromCommit: snapshot.target.fromCommit } : {}),
    toCommit: snapshot.target.toCommit,
    includeUncommittedChanges: snapshot.target.includeUncommittedChanges,
    expectedWorkspaceHead: receipt.baseCommit,
    observedWorkspaceHead: receipt.observedHead,
    expectedDiffHash: receipt.expectedHash,
    observedDiffHash: receipt.observedHash,
    changedPathCount: snapshot.changes.length,
  };
}

/**
 * Save the target change as text beside the verified workspace and index where each path starts.
 * Binary changes appear as one `Binary files … differ` line instead of the canonical patch's
 * encoded blocks. Start lines are omitted when Git's path list does not match the headers.
 */
async function writeTargetDiff(
  snapshot: ReviewSnapshot,
  parent: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<ReviewTargetDiffFile | undefined> {
  const { fromCommit, toCommit, includeUncommittedChanges } = snapshot.target;
  if (!fromCommit || snapshot.changes.length === 0) return undefined;
  const diff = ["diff", "--no-color", "--no-ext-diff", "--no-textconv"];
  const range = includeUncommittedChanges ? ["HEAD"] : [fromCommit, toCommit];
  const [patch, names] = await Promise.all([
    runGitBuffer(cwd, [...diff, ...range], undefined, signal),
    runGit(cwd, [...diff, "--name-only", "-z", ...range], undefined, signal),
  ]);
  await writeFile(join(parent, TARGET_DIFF_FILE), patch, { signal });
  const { lineCount, headerLines } = indexPatchLines(patch);
  const paths = names.split("\0").filter(Boolean);
  const startLines = new Map<string, number>();
  if (paths.length === headerLines.length) {
    for (const [position, path] of paths.entries()) {
      const line = headerLines[position];
      if (line !== undefined) startLines.set(path, line);
    }
  }
  return { path: `../${TARGET_DIFF_FILE}`, lineCount, startLines };
}

/** Compare the frozen, staged patch with captured HEAD, never with the caller's live index. */
async function matchesReviewedCommit(
  cwd: string,
  snapshot: ReviewSnapshot,
  signal?: AbortSignal,
): Promise<boolean> {
  const { target } = snapshot;
  if (!target.includeUncommittedChanges) return true;
  if (target.fromCommit === target.toCommit) return snapshot.changes.length === 0;
  const changed = await runGitBuffer(
    cwd,
    [
      "diff",
      "--cached",
      "--no-renames",
      "--ignore-submodules=none",
      "--name-only",
      "-z",
      target.toCommit,
      "--",
    ],
    undefined,
    signal,
  );
  return changed.length === 0;
}

/**
 * Materialize one exact Review Snapshot as a disposable Agent Workspace.
 * Filesystem targets replay one already-hashed canonical patch over the exact
 * freeze base and stage it so each Reviewer Session sees the frozen after state.
 * Verification re-reads the workspace through the canonical patch compiler.
 * A failure releases the workspace; if that fails too, it rejects with an
 * {@link AgentWorkspaceReleaseError} around the original error.
 */
export async function materializeReviewWorkspace(
  snapshot: ReviewSnapshot,
  signal?: AbortSignal,
): Promise<ReviewWorkspace> {
  signal?.throwIfAborted();
  const baseCommit = workspaceHead(snapshot);
  const patch = snapshot.target.includeUncommittedChanges
    ? await readReviewDiff(snapshot.repositoryRoot, snapshot, undefined, signal)
    : undefined;

  let workspace: DisposableAgentWorkspace;
  try {
    workspace = await createDisposableWorkspace({
      owner: "review",
      state: {
        repositoryRoot: snapshot.repositoryRoot,
        baseCommit,
        ...(patch ? { patch } : {}),
        expectedHash: snapshot.diffHash,
      },
      readPatch: (cwd, readSignal) =>
        readReviewDiff(cwd, workspaceSnapshot(snapshot, cwd), undefined, readSignal),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    throw reviewFreezeError(error);
  }

  const { cwd } = workspace;
  let targetDiff: ReviewTargetDiffFile | undefined;
  let matchesCommit: boolean;
  try {
    matchesCommit = await matchesReviewedCommit(cwd, snapshot, signal);
    targetDiff = await writeTargetDiff(snapshot, workspace.parentDirectory, cwd, signal);
  } catch (error) {
    const failure = await workspace.release();
    throw failure ? new AgentWorkspaceReleaseError(error, failure) : error;
  }

  return {
    cwd,
    receipt: reviewReceipt(snapshot, workspace.receipt),
    matchesCommit,
    ...(targetDiff ? { targetDiff } : {}),
    async release() {
      const failure = await workspace.release();
      return failure && reviewWorkspaceCleanupWarning(failure);
    },
  };
}
