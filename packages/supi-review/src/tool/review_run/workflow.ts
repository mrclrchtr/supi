import type {
  AgentRunAuxiliaryModelSnapshot,
  AgentRunProviderAuthority,
  AgentRunRegistry,
} from "@mrclrchtr/supi-agent-runtime/api";
import {
  captureAgentRunAuxiliaryModels,
  combineAgentRunUsage,
  raceAgentRunStartup,
} from "@mrclrchtr/supi-agent-runtime/api";
import { runDependencyBootstrap } from "@mrclrchtr/supi-agent-runtime/workspace";
import { supiProjectTrustFor } from "@mrclrchtr/supi-core/config";
import type { ChildWebToolProvision } from "@mrclrchtr/supi-core/session";
import type { LocalReviewAuditStore } from "../../audit/local-review-audit-store.ts";
import { isRootCommit, resolveReviewSnapshot, summarizeReviewSnapshot } from "../../git.ts";
import { normalizeReviewInput } from "../../review-input.ts";
import { normalizeReviewScope, validateReviewScope } from "../../review-scope.ts";
import { resolveReviewCriteria } from "../../target/criteria.ts";
import { reviewTargetEndpoints } from "../../target/input.ts";
import type { ReviewInstructionFiles } from "../../target/instruction-files.ts";
import type { ReviewThinkingLevel } from "../../thinking.ts";
import type {
  ReviewBatchDetails,
  ReviewInput,
  ReviewModelSelection,
  ReviewScope,
  ReviewSnapshot,
  ReviewTargetSpec,
  ReviewTask,
  ReviewTaskResult,
} from "../../types.ts";
import {
  materializeReviewWorkspace,
  type ReviewWorkspace,
} from "../../workspace/review-workspace.ts";
import {
  executeReviewTasks,
  type ReviewExecutionBatch,
  type ReviewExecutionUpdate,
} from "./execution.ts";

/** Tool update callback signature shared across workflow adapters. */
type OnUpdate = ReviewExecutionUpdate;

/** Complete caller-defined Review request. */
export interface RunReviewInput {
  cwd: string;
  providerAuthority?: AgentRunProviderAuthority;
  target: ReviewTargetSpec;
  review: ReviewInput;
  /** Optional batch-level path focus, validated in the frozen after state. */
  scope?: ReviewScope;
  reviewerModel: ReviewModelSelection;
  /** Requested thinking level for Reviewer Sessions in this workflow. */
  reviewerThinkingLevel?: ReviewThinkingLevel;
  /** Opt Reviewer investigation into Pi codemode and scoped auxiliary models. */
  reviewerCodemodeEnabled?: boolean;
  /** Reviewer Web Access snapshot captured in the containing session; omitted means none. */
  reviewerWebTools?: ChildWebToolProvision;
  /** Optional explicit second model for fresh inspection or Submission Recovery. */
  recoveryModel?: ReviewModelSelection;
  /** Requested recovery model id when configuration did not resolve. */
  recoveryModelId?: string;
  /** Shell command run once before reviewer fan-out. */
  bootstrapCommand?: string;
  projectTrusted?: boolean;
  /** Project selections must resolve in the frozen target, even on ID collisions. */
  projectProfileIds?: readonly string[];
  /** Present when local reviewer replay is enabled. */
  auditStore?: LocalReviewAuditStore;
  /** Registry for the Pi runtime that owns the Review request. */
  registry?: AgentRunRegistry;
  signal?: AbortSignal;
  onUpdate?: OnUpdate;
}

/** Translate a resolveReviewSnapshot error to a no-target reason. */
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

type MaterializedReviewWorkspace =
  | { kind: "ready"; workspace: ReviewWorkspace }
  | { kind: "invalid"; reason: string; cause?: unknown };

/** Materialize the frozen after state and validate its batch Review Scope before fan-out. */
async function materializeReviewWorkspaceWithScope(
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

interface DependencyBootstrapInput {
  cwd: string;
  command?: string;
  signal?: AbortSignal;
  onUpdate?: OnUpdate;
}

/** Run the configured command once before reviewers share the workspace. */
async function bootstrapReviewWorkspace(input: DependencyBootstrapInput): Promise<boolean> {
  const command = input.command?.trim();
  if (!command) return false;
  input.onUpdate?.({
    content: [{ type: "text", text: "Bootstrapping dependencies…" }],
    details: {},
  });
  await runDependencyBootstrap(input.cwd, command, input.signal);
  return true;
}

function hasChangeTask(tasks: ReviewTask[]): boolean {
  return tasks.some((task) => task.mode === "change");
}

/** Use an after-state title when every task audits the current filesystem state. */
function reviewModeSnapshot(snapshot: ReviewSnapshot, review: ReviewInput): ReviewSnapshot {
  if (!hasChangeTask(review.tasks) && snapshot.target.includeUncommittedChanges) {
    return { ...snapshot, title: "Current filesystem" };
  }
  return snapshot;
}

async function targetRuleError(
  snapshot: ReviewSnapshot,
  review: ReviewInput,
  signal?: AbortSignal,
): Promise<string | undefined> {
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

/**
 * Explain an empty change and the usual cause: the Review freezes the session's working
 * directory, so work in another Git worktree only appears as a committed target.
 */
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

/** Normalize Review input and resolve its Review Target. */
async function resolveReviewInput(input: RunReviewInput): Promise<ResolvedReviewInput> {
  try {
    const review = normalizeReviewInput(input.review);
    const scope = normalizeReviewScope(input.scope);
    // Materialization later verifies this exact snapshot.
    const snapshot = await resolveReviewSnapshot(input.cwd, input.target, input.signal);
    return { kind: "ready", snapshot, review, scope };
  } catch (error) {
    input.signal?.throwIfAborted();
    return { kind: "no-target", reason: snapshotErrorReason(error) };
  }
}

function captureReviewerAuxiliaryModels(
  enabled: boolean | undefined,
  providerAuthority?: AgentRunProviderAuthority,
): Promise<AgentRunAuxiliaryModelSnapshot | undefined> {
  if (!enabled || !providerAuthority) return Promise.resolve(undefined);
  return captureAgentRunAuxiliaryModels(providerAuthority);
}

/**
 * A Review that passed the start boundary: its target is frozen in a verified Review Workspace,
 * any configured Dependency Bootstrap has run, and its tasks are resolved. The owner must pass it
 * to {@link executePreparedReview}, which removes the workspace once every task is terminal.
 */
export interface PreparedReview {
  /** Execution settings without the original signal and progress callback. */
  readonly request: Omit<RunReviewInput, "signal" | "onUpdate">;
  /** Resolved snapshot, with the after-state title applied for all-state batches. */
  readonly snapshot: ReviewSnapshot;
  readonly review: ReviewInput;
  readonly scope: ReviewScope;
  /** Frozen workspace and its Review Workspace Receipt. */
  readonly workspace: ReviewWorkspace;
  readonly dependencyBootstrapConfigured: boolean;
  /** Repository instruction files shared by the batch. */
  readonly instructionFiles: ReviewInstructionFiles;
  /** Private criteria frozen for each task before bootstrap. */
  readonly criteria?: Awaited<ReturnType<typeof resolveReviewCriteria>>["criteria"];
  readonly authorizedAuxiliaryModels?: AgentRunAuxiliaryModelSnapshot;
}

/** Result of {@link prepareReview}: a prepared Review or the reason no Review can start. */
export type PrepareReviewOutcome =
  | { kind: "prepared"; review: PreparedReview }
  | { kind: "no-target"; reason: string }
  | { kind: "invalid"; reason: string; cause?: unknown };

/** Cancellation and progress for executing one prepared Review. */
export interface ExecutePreparedReviewControl {
  signal?: AbortSignal;
  onUpdate?: OnUpdate;
  /** Batch identity and per-task result observer of a Background Review. */
  batch?: ReviewExecutionBatch;
}

/**
 * Run the Review start boundary: validate input, resolve the Review Target, materialize and verify
 * the Review Workspace, and run any configured Dependency Bootstrap. Any failure removes the
 * workspace; cancellation rejects after that cleanup.
 */
export async function prepareReview(input: RunReviewInput): Promise<PrepareReviewOutcome> {
  input.signal?.throwIfAborted();
  const capture = captureReviewerAuxiliaryModels(
    input.reviewerCodemodeEnabled,
    input.providerAuthority,
  );
  const { result: captureResult } = raceAgentRunStartup(capture, input.signal);
  const authorizedAuxiliaryModels = await captureResult;
  input.signal?.throwIfAborted();
  const resolved = await resolveReviewInput(input);
  if (resolved.kind !== "ready") return resolved;
  const { snapshot: resolvedSnapshot, review, scope } = resolved;
  const ruleError = await targetRuleError(resolvedSnapshot, review, input.signal);
  if (ruleError) return { kind: "invalid" as const, reason: ruleError };
  const snapshot = reviewModeSnapshot(resolvedSnapshot, review);

  input.onUpdate?.({
    content: [{ type: "text", text: "Freezing Review Workspace…" }],
    details: {
      completedCount: 0,
      totalCount: review.tasks.length,
      targetTitle: snapshot.title,
      reviewerModelId: input.reviewerModel.canonicalId,
      ...(review.sharedContext ? { sharedContext: review.sharedContext } : {}),
      ...(scope.paths?.length ? { scope } : {}),
      tasks: review.tasks,
      taskIds: review.tasks.map((task) => task.id),
    },
  });
  const materializedWorkspace = await materializeReviewWorkspaceWithScope(
    snapshot,
    scope,
    input.signal,
  );
  if (materializedWorkspace.kind === "invalid") return materializedWorkspace;
  const { workspace } = materializedWorkspace;

  const trust = supiProjectTrustFor(input.cwd, input.projectTrusted ?? false);
  let selection: Awaited<ReturnType<typeof resolveReviewCriteria>>;
  try {
    selection = await resolveReviewCriteria({
      root: workspace.cwd,
      cwd: input.cwd,
      review,
      scope,
      trust,
      projectProfileIds: input.projectProfileIds,
      snapshot,
    });
  } catch (error) {
    await workspace.cleanup();
    input.signal?.throwIfAborted();
    return { kind: "invalid", reason: error instanceof Error ? error.message : String(error) };
  }

  let dependencyBootstrapConfigured: boolean;
  try {
    dependencyBootstrapConfigured = await bootstrapReviewWorkspace({
      cwd: workspace.cwd,
      command: input.bootstrapCommand,
      signal: input.signal,
      onUpdate: input.onUpdate,
    });
  } catch {
    await workspace.cleanup();
    input.signal?.throwIfAborted();
    return { kind: "invalid" as const, reason: "Configured Dependency Bootstrap failed." };
  }

  const { signal: _signal, onUpdate: _onUpdate, ...request } = input;
  return {
    kind: "prepared",
    review: {
      request,
      snapshot,
      review,
      scope,
      workspace,
      dependencyBootstrapConfigured,
      ...selection,
      ...(authorizedAuxiliaryModels ? { authorizedAuxiliaryModels } : {}),
    },
  };
}

/**
 * Run the Reviewer Sessions of a prepared Review in its frozen workspace, then remove the workspace
 * once every Review Task is terminal. A cleanup failure becomes the result's cleanup warning.
 */
export async function executePreparedReview(
  prepared: PreparedReview,
  control: ExecutePreparedReviewControl = {},
) {
  const { request, snapshot, review, scope, workspace } = prepared;
  let results: ReviewTaskResult[];
  let cleanupWarning: Awaited<ReturnType<typeof workspace.cleanup>>;
  try {
    results = await executeReviewTasks({
      workspaceCwd: workspace.cwd,
      snapshot,
      review,
      scope,
      model: request.reviewerModel,
      reviewerThinkingLevel: request.reviewerThinkingLevel,
      projectTrusted: request.projectTrusted,
      signal: control.signal,
      onUpdate: control.onUpdate,
      audit: request.auditStore
        ? { store: request.auditStore, workspaceReceipt: workspace.receipt }
        : undefined,
      dependencyBootstrapConfigured: prepared.dependencyBootstrapConfigured,
      criteria: prepared.criteria,
      instructionFiles: prepared.instructionFiles,
      providerAuthority: request.providerAuthority,
      recoveryModel: request.recoveryModel,
      recoveryModelId: request.recoveryModelId,
      registry: request.registry,
      reviewerCodemodeEnabled: request.reviewerCodemodeEnabled ?? false,
      authorizedAuxiliaryModels: prepared.authorizedAuxiliaryModels,
      reviewerWebTools: request.reviewerWebTools,
      targetDiff: workspace.targetDiff,
      batch: control.batch,
    });
  } finally {
    cleanupWarning = await workspace.cleanup();
  }
  const details = reviewBatchDetails(prepared, results, cleanupWarning);
  const usage = combineAgentRunUsage(results.map((result) => result.usage));
  return { kind: "completed" as const, details, ...(usage ? { usage } : {}) };
}

/**
 * Review Engine details of a prepared Review with the given task results. A running Background
 * Review passes only its finished results.
 */
export function reviewBatchDetails(
  prepared: PreparedReview,
  results: ReviewTaskResult[],
  cleanupWarning?: ReviewBatchDetails["cleanupWarning"],
): ReviewBatchDetails {
  const { snapshot, review, scope, workspace } = prepared;
  return {
    kind: "review-batch",
    snapshot: summarizeReviewSnapshot(snapshot),
    review,
    ...(scope.paths?.length ? { scope } : {}),
    workspaceReceipt: workspace.receipt,
    ...(cleanupWarning ? { cleanupWarning } : {}),
    results,
  };
}

/** Execute one caller-defined Review in the foreground: prepare it, then run it to completion. */
export async function runReview(input: RunReviewInput) {
  const prepared = await prepareReview(input);
  if (prepared.kind !== "prepared") return prepared;
  return executePreparedReview(prepared.review, {
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.onUpdate ? { onUpdate: input.onUpdate } : {}),
  });
}
