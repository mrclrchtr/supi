import type { ReviewCriteriaChange, ReviewCriteriaIdentity } from "../../criteria-types.ts";
import type { TaskCriteria } from "../../target/criteria.ts";
import { resolveReviewCriteria } from "../../target/criteria.ts";
import { buildReviewCriteriaIdentity, diffReviewCriteria } from "../../target/criteria-changes.ts";
import type { ReviewInstructionFiles } from "../../target/instruction-files.ts";
import type { ReviewInput, ReviewScope, ReviewSnapshot } from "../../types.ts";
import type { ReviewWorkspaceCleanupWarning } from "../../workspace/review-workspace.ts";
import { reviewCriteriaDigest } from "./checkpoint.ts";
import type { ReviewRunContinuation } from "./checkpoint-types.ts";
import { reviewWorkspaceCleanupReason } from "./workflow-target.ts";

function requiredProjectProfileIds(
  continuation: ReviewRunContinuation | undefined,
  review: ReviewInput,
): string[] | undefined {
  if (!continuation) return undefined;
  const ids = new Set<string>();
  for (const task of review.tasks) {
    const profile = continuation.tasks.get(task.id)?.criteriaIdentity.profile;
    if (profile?.origin === "project") ids.add(profile.id);
  }
  return ids.size > 0 ? [...ids] : undefined;
}

export async function resolveContinuationCriteria(options: {
  readonly continuation?: ReviewRunContinuation;
  readonly review: ReviewInput;
  readonly selection: {
    readonly criteria: ReadonlyMap<string, TaskCriteria>;
    readonly instructionFiles: ReviewInstructionFiles;
  };
  readonly workspace: { cleanup(): Promise<ReviewWorkspaceCleanupWarning | undefined> };
  readonly computeDigests: boolean;
  readonly signal?: AbortSignal;
}): Promise<
  | {
      kind: "ready";
      criteriaDigests: Map<string, string>;
      criteriaIdentities: Map<string, ReviewCriteriaIdentity>;
      criteriaChanges?: Map<string, ReviewCriteriaChange[]>;
    }
  | { kind: "invalid"; reason: string }
> {
  if (!options.continuation && !options.computeDigests) {
    return { kind: "ready", criteriaDigests: new Map(), criteriaIdentities: new Map() };
  }
  const criteriaDigests = new Map(
    options.review.tasks.map((task) => [
      task.id,
      reviewCriteriaDigest(
        task,
        options.selection.criteria.get(task.id),
        options.selection.instructionFiles,
      ),
    ]),
  );
  const criteriaIdentities = new Map(
    options.review.tasks.map((task) => [
      task.id,
      buildReviewCriteriaIdentity(
        task,
        options.selection.criteria.get(task.id),
        options.selection.instructionFiles,
      ),
    ]),
  );
  if (!options.continuation) {
    return { kind: "ready", criteriaDigests, criteriaIdentities };
  }
  const reviewTaskIds = new Set(options.review.tasks.map((task) => task.id));
  if (options.continuation.tasks.size === 0) {
    return continuationCriteriaError(options, options.review.tasks[0]?.id ?? "unknown");
  }
  for (const taskId of options.continuation.tasks.keys()) {
    if (!reviewTaskIds.has(taskId)) {
      return continuationCriteriaError(options, taskId);
    }
  }
  const criteriaChanges = new Map<string, ReviewCriteriaChange[]>();
  for (const task of options.review.tasks) {
    const baseline = options.continuation.tasks.get(task.id)?.criteriaIdentity;
    if (!baseline) continue;
    const current = criteriaIdentities.get(task.id);
    if (!current) return continuationCriteriaError(options, task.id);
    criteriaChanges.set(task.id, diffReviewCriteria(baseline, current));
  }
  if (criteriaChanges.size === 0) {
    return continuationCriteriaError(options, options.review.tasks[0]?.id ?? "unknown");
  }
  return { kind: "ready", criteriaDigests, criteriaIdentities, criteriaChanges };
}

async function continuationCriteriaError(
  options: {
    readonly workspace: { cleanup(): Promise<ReviewWorkspaceCleanupWarning | undefined> };
    readonly signal?: AbortSignal;
  },
  taskId: string,
) {
  const cleanupWarning = await options.workspace.cleanup();
  options.signal?.throwIfAborted();
  return {
    kind: "invalid" as const,
    reason: reviewWorkspaceCleanupReason(
      `Review Task "${taskId}" cannot continue without its saved Review Criteria identity; start a fresh review.`,
      cleanupWarning,
    ),
  };
}

export async function resolvePreparedCriteria(options: {
  readonly workspace: {
    readonly cwd: string;
    cleanup(): Promise<ReviewWorkspaceCleanupWarning | undefined>;
  };
  readonly cwd: string;
  readonly review: ReviewInput;
  readonly scope: ReviewScope;
  readonly trust: Parameters<typeof resolveReviewCriteria>[0]["trust"];
  readonly projectProfileIds?: readonly string[];
  readonly snapshot: ReviewSnapshot;
  readonly continuation?: ReviewRunContinuation;
  readonly capture?: boolean;
  readonly signal?: AbortSignal;
}): Promise<
  | {
      kind: "ready";
      selection: Awaited<ReturnType<typeof resolveReviewCriteria>>;
      criteriaDigests: Map<string, string>;
      criteriaIdentities: Map<string, ReviewCriteriaIdentity>;
      criteriaChanges?: Map<string, ReviewCriteriaChange[]>;
    }
  | { kind: "invalid"; reason: string }
> {
  const requiredProfiles = requiredProjectProfileIds(options.continuation, options.review);
  let selection: Awaited<ReturnType<typeof resolveReviewCriteria>>;
  try {
    selection = await resolveReviewCriteria({
      root: options.workspace.cwd,
      cwd: options.cwd,
      review: options.review,
      scope: options.scope,
      trust: options.trust,
      projectProfileIds: options.projectProfileIds,
      requiredProjectProfileIds: requiredProfiles,
      snapshot: options.snapshot,
    });
  } catch (error) {
    const cleanupWarning = await options.workspace.cleanup();
    options.signal?.throwIfAborted();
    return {
      kind: "invalid",
      reason: reviewWorkspaceCleanupReason(
        error instanceof Error ? error.message : String(error),
        cleanupWarning,
      ),
    };
  }
  const continuation = await resolveContinuationCriteria({
    ...(options.continuation ? { continuation: options.continuation } : {}),
    review: options.review,
    selection,
    workspace: options.workspace,
    computeDigests: options.capture === true,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (continuation.kind === "invalid") return continuation;
  return {
    kind: "ready",
    selection,
    criteriaDigests: continuation.criteriaDigests,
    criteriaIdentities: continuation.criteriaIdentities,
    ...(continuation.criteriaChanges ? { criteriaChanges: continuation.criteriaChanges } : {}),
  };
}
