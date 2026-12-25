import type {
  AgentRunAuxiliaryModelSnapshot,
  AgentRunProviderAuthority,
} from "@mrclrchtr/supi-agent-runtime/api";
import { captureAgentRunAuxiliaryModels } from "@mrclrchtr/supi-agent-runtime/api";
import { runDependencyBootstrap } from "@mrclrchtr/supi-agent-runtime/workspace";
import { isRootCommit, resolveReviewSnapshot } from "../../git.ts";
import { resolveGitRepositoryRoot } from "../../git-command.ts";
import { normalizeReviewInput } from "../../review-input.ts";
import { normalizeReviewScope, validateReviewScope } from "../../review-scope.ts";
import { normalizeReviewTarget, reviewTargetEndpoints } from "../../target/input.ts";
import { resolveReviewTargetEndpoint } from "../../target/resolve.ts";
import type {
  ReviewInput,
  ReviewScope,
  ReviewSnapshot,
  ReviewTargetSpec,
  ReviewTask,
} from "../../types.ts";
import {
  materializeReviewWorkspace,
  type ReviewWorkspace,
  type ReviewWorkspaceCleanupWarning,
} from "../../workspace/review-workspace.ts";
import type { ReviewedSnapshot, ReviewRunContinuation } from "./checkpoint-types.ts";
import type { ReviewExecutionProgressDetails, ReviewExecutionUpdate } from "./execution.ts";

function snapshotErrorReason(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Could not resolve the Review Target.";
}

function workspaceFailureReason(error: unknown): string {
  if (error instanceof Error && error.message.startsWith("Review Workspace ")) {
    return error.message;
  }
  return "Could not create the Review Workspace.";
}

/** Keep the cleanup warning and recovery command on an invalid Review reason. */
export function reviewWorkspaceCleanupReason(
  reason: string,
  cleanupWarning?: ReviewWorkspaceCleanupWarning,
): string {
  return cleanupWarning
    ? `${reason} Review Workspace cleanup warning: ${cleanupWarning.message} Recovery: ${cleanupWarning.recoveryCommand}`
    : reason;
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
    return { kind: "invalid", reason: reviewWorkspaceCleanupReason(reason, cleanupWarning) };
  }
  return { kind: "ready", workspace };
}

/** Run the configured command once before reviewers share the workspace. */
export async function bootstrapReviewWorkspace(input: {
  cwd: string;
  command?: string;
  signal?: AbortSignal;
  onUpdate?: ReviewExecutionUpdate;
  presentation: ReviewExecutionProgressDetails;
}): Promise<boolean> {
  const command = input.command?.trim();
  if (!command) return false;
  input.onUpdate?.({
    content: [{ type: "text", text: "Bootstrapping dependencies…" }],
    details: input.presentation,
  });
  await runDependencyBootstrap(input.cwd, command, input.signal);
  return true;
}

function hasChangeTask(tasks: ReviewTask[]): boolean {
  return tasks.some((task) => task.mode === "change");
}

/** Use an after-state title when every task audits the current filesystem state. */
export function reviewModeSnapshot(snapshot: ReviewSnapshot, review: ReviewInput): ReviewSnapshot {
  if (!hasChangeTask(review.tasks) && snapshot.target.includeUncommittedChanges) {
    return { ...snapshot, title: "Current filesystem" };
  }
  return snapshot;
}

/** Validate the task-owned Review Mode against the resolved Review Target. */
export async function targetRuleError(
  snapshot: ReviewSnapshot,
  review: ReviewInput,
  signal?: AbortSignal,
  expected?: ReviewedSnapshot,
): Promise<string | undefined> {
  // A state task may have shared a before endpoint with a change sibling.
  if (expected) return resumeTargetError(snapshot, expected);
  const change = hasChangeTask(review.tasks);
  const requestedTarget = reviewTargetEndpoints(snapshot.requestedTarget);
  if (!change && requestedTarget.from !== undefined) {
    return "Review Targets for all-state tasks must not set from.";
  }
  if (!snapshot.target.includeUncommittedChanges && change && requestedTarget.from === undefined) {
    return "A committed change Review Target requires an explicit from endpoint.";
  }
  if (!snapshot.target.includeUncommittedChanges && change) {
    const root = await isRootCommit(snapshot.repositoryRoot, snapshot.target.toCommit, signal);
    if (root) return "A committed change Review Target cannot use a root commit as to.";
  }
  if (change && snapshot.changes.length === 0) return emptyChangeError(snapshot.target);
  return undefined;
}

function resumeTargetError(snapshot: ReviewSnapshot, expected: ReviewedSnapshot) {
  const { target } = snapshot;
  if (
    expected.diffHash !== snapshot.diffHash ||
    expected.target.toCommit !== target.toCommit ||
    expected.target.fromCommit !== target.fromCommit ||
    expected.target.includeUncommittedChanges !== target.includeUncommittedChanges
  )
    return "The original frozen Review target has changed. Start a fresh review.";
  return undefined;
}

function emptyChangeError(target: ReviewSnapshot["target"]): string {
  const from = target.fromCommit?.slice(0, 12) ?? "(none)";
  const to = target.includeUncommittedChanges
    ? "the session's working tree"
    : target.toCommit.slice(0, 12);
  return [
    `Every change Review Task requires a non-empty canonical change; ${from} → ${to} has none.`,
    "A Review freezes the session's working directory. For work in another Git worktree, commit it there and pass target committed: { from: <base commit>, to: <branch> }.",
  ].join(" ");
}

type ResolvedReviewInput =
  | { kind: "ready"; snapshot: ReviewSnapshot; review: ReviewInput; scope: ReviewScope }
  | { kind: "no-target"; reason: string }
  | { kind: "invalid"; reason: string };

/** Resolve the original change before commits and verify that they still exist. */
async function originalPinnedFrom(input: {
  readonly repositoryRoot: string;
  readonly review: ReviewInput;
  readonly continuation: ReviewRunContinuation;
  readonly signal?: AbortSignal;
}): Promise<{ from?: string } | { reason: string }> {
  let pinnedFrom: string | undefined;
  for (const task of input.review.tasks) {
    if (task.mode !== "change" || !input.continuation.tasks.has(task.id)) continue;
    const from = input.continuation.tasks.get(task.id)?.assignment.resolvedTarget.fromCommit;
    if (!from) {
      return {
        reason: `The original change Review Task "${task.id}" has no resolved before commit to pin; start a fresh review.`,
      };
    }
    if (pinnedFrom !== undefined && pinnedFrom !== from) {
      return {
        reason:
          "Review Follow-up change tasks must share the original before commit; start a fresh review.",
      };
    }
    pinnedFrom = from;
  }
  if (!pinnedFrom) return {};
  try {
    return {
      from: await resolveReviewTargetEndpoint(
        input.repositoryRoot,
        pinnedFrom,
        "from",
        input.signal,
      ),
    };
  } catch {
    input.signal?.throwIfAborted();
    return {
      reason: `Review Follow-up cannot use the original before commit ${pinnedFrom}: it is unavailable in this repository. Start a fresh review for a different base.`,
    };
  }
}

/** Reject an explicit follow-up before endpoint that differs from or cannot resolve to the pin. */
async function requestedBaseError(input: {
  readonly repositoryRoot: string;
  readonly endpoint: string;
  readonly pinned: string;
  readonly signal?: AbortSignal;
}): Promise<string | undefined> {
  const guidance = `Omit "from" to reuse the original before commit ${input.pinned}, or start a fresh review for another base.`;
  try {
    const requestedFrom = await resolveReviewTargetEndpoint(
      input.repositoryRoot,
      input.endpoint,
      "from",
      input.signal,
    );
    if (requestedFrom === input.pinned) return undefined;
    return `Review Follow-up requested a different base. ${guidance}`;
  } catch {
    input.signal?.throwIfAborted();
    return `Review Follow-up could not resolve the requested base. ${guidance}`;
  }
}

function pinTargetBefore(target: ReviewTargetSpec, from: string): ReviewTargetSpec {
  const endpoints = reviewTargetEndpoints(target);
  if (endpoints.kind === "workingTree") return { workingTree: { from } };
  return {
    committed: {
      from,
      ...(endpoints.to === undefined ? {} : { to: endpoints.to }),
    },
  };
}

/** Whether a Follow-up targets the same repository as its saved assignment. */
function continuationRepositoryError(
  continuation: ReviewRunContinuation | undefined,
  repositoryRoot: string,
): string | undefined {
  if (!continuation) return undefined;
  if (
    continuation.repositoryRoot === repositoryRoot &&
    [...continuation.tasks.values()].every(
      (task) => task.assignment.repositoryRoot === repositoryRoot,
    )
  ) {
    return undefined;
  }
  return "Review Follow-up must target the same repository as the original Review Task.";
}

/**
 * Pin a change follow-up to the original resolved before commit while resolving a new after
 * state in the same repository. State follow-ups keep their after-state-only target rules.
 */
async function pinnedFollowUpTarget(input: {
  readonly cwd: string;
  readonly target: ReviewTargetSpec;
  readonly review: ReviewInput;
  readonly continuation?: ReviewRunContinuation;
  readonly signal?: AbortSignal;
}): Promise<{ target: ReviewTargetSpec } | { reason: string }> {
  const { continuation, review, signal } = input;
  if (!continuation) return { target: input.target };
  let repositoryRoot: string;
  try {
    repositoryRoot = await resolveGitRepositoryRoot(input.cwd, signal);
  } catch {
    signal?.throwIfAborted();
    return {
      reason: "Review Follow-up must target the same repository as the original Review Task.",
    };
  }
  const repositoryError = continuationRepositoryError(continuation, repositoryRoot);
  if (repositoryError) return { reason: repositoryError };
  if (!hasChangeTask(review.tasks)) return { target: input.target };
  const pinned = await originalPinnedFrom({
    repositoryRoot,
    review,
    continuation,
    ...(signal ? { signal } : {}),
  });
  if ("reason" in pinned) return { reason: pinned.reason };
  const target = normalizeReviewTarget(input.target);
  if (!pinned.from) return { target };
  const endpoints = reviewTargetEndpoints(target);
  if (endpoints.from !== undefined) {
    const error = await requestedBaseError({
      repositoryRoot,
      endpoint: endpoints.from,
      pinned: pinned.from,
      ...(signal ? { signal } : {}),
    });
    if (error) return { reason: error };
  }
  return { target: pinTargetBefore(target, pinned.from) };
}

/** Normalize Review input and resolve its Review Target. */
export async function resolveReviewInput(input: {
  readonly cwd: string;
  readonly target: ReviewTargetSpec;
  readonly review: ReviewInput;
  readonly scope?: ReviewScope;
  readonly continuation?: ReviewRunContinuation;
  readonly signal?: AbortSignal;
}): Promise<ResolvedReviewInput> {
  try {
    const review = normalizeReviewInput(input.review);
    const scope = normalizeReviewScope(input.scope);
    const pinned = await pinnedFollowUpTarget({
      cwd: input.cwd,
      target: input.target,
      review,
      ...(input.continuation ? { continuation: input.continuation } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    if ("reason" in pinned) return { kind: "invalid", reason: pinned.reason };
    const snapshot = await resolveReviewSnapshot(input.cwd, pinned.target, input.signal);
    return { kind: "ready", snapshot, review, scope };
  } catch (error) {
    input.signal?.throwIfAborted();
    const reason = snapshotErrorReason(error);
    return {
      kind: "no-target",
      reason: input.continuation?.resume
        ? `${reason} Restore the original snapshot to retry, or start a fresh review.`
        : reason,
    };
  }
}

export function captureReviewerAuxiliaryModels(
  enabled: boolean | undefined,
  providerAuthority?: AgentRunProviderAuthority,
): Promise<AgentRunAuxiliaryModelSnapshot | undefined> {
  if (!enabled || !providerAuthority) return Promise.resolve(undefined);
  return captureAgentRunAuxiliaryModels(providerAuthority);
}
