import type { ReviewCriteriaChange, ReviewCriteriaIdentity } from "../../criteria-types.ts";
import type { TaskCriteria } from "../../target/criteria.ts";
import { resolveReviewCriteria } from "../../target/criteria.ts";
import { buildReviewCriteriaIdentity, diffReviewCriteria } from "../../target/criteria-changes.ts";
import type { ReviewInstructionFiles } from "../../target/instruction-files.ts";
import type { ReviewInput, ReviewScope, ReviewSnapshot } from "../../types.ts";
import type {
  ReviewWorkspace,
  ReviewWorkspaceCleanupWarning,
} from "../../workspace/review-workspace.ts";
import { reviewCriteriaDigest } from "./checkpoint.ts";
import { assertVerificationAllowed } from "./checkpoint-carry.ts";
import type { ReviewRunContinuation } from "./checkpoint-types.ts";
import { buildVerificationDelta } from "./verification-delta.ts";
import { FULL_REVIEW_PREFIX } from "./verification-messages.ts";
import { prepareVerification } from "./verification-protocol.ts";
import type { RunReviewInput } from "./workflow.ts";
import { reviewWorkspaceCleanupReason } from "./workflow-target.ts";

/** Validate every requested verification against the frozen index before any bootstrap or fan-out. */
export async function prepareVerifications(
  input: RunReviewInput,
  snapshot: ReviewSnapshot,
  workspace: ReviewWorkspace,
  criteria: Extract<Awaited<ReturnType<typeof resolvePreparedCriteria>>, { kind: "ready" }>,
) {
  const verifications = new Map<string, ReturnType<typeof prepareVerification>>();
  const tasks = input.continuation?.tasks;
  if (!tasks) return verifications;
  for (const [id, task] of tasks) {
    if (!task.verification) continue;
    const { predecessor, assignment } = task;
    const { result } = predecessor;
    assertVerificationAllowed(predecessor);
    const criteriaIdentity = criteria.criteriaIdentities.get(id);
    if (!criteriaIdentity) throw new Error("Missing verification criteria identity.");
    const evidence = await buildVerificationDelta({
      predecessor,
      assignment,
      snapshot,
      workspace,
      criteriaIdentity,
      signal: input.signal,
    }).catch(() => {
      // Git diagnostics may contain private workspace paths or target content.
      throw new Error("Could not reconstruct the Verification Delta.");
    });
    if (evidence.kind !== "ready") throw new Error(`${FULL_REVIEW_PREFIX}${evidence.reason}`);
    verifications.set(
      id,
      prepareVerification({
        evidence,
        assignment,
        model: input.taskModels?.get(id) ?? input.reviewerModel,
        context: input.continuation?.resume?.inspection.context ?? task.baseContext,
        resume: input.continuation?.resume?.inspection,
        cwd: workspace.cwd,
        reviewerCodemodeEnabled: input.reviewerCodemodeEnabled,
        retrospectiveEnabled: Boolean(input.registry),
        webToolNames: input.reviewerWebTools?.toolNames,
        workspace: {
          dependencyBootstrapRan: Boolean(input.bootstrapCommand?.trim()),
          targetDiff: workspace.targetDiff,
          instructionFiles: criteria.selection.instructionFiles,
          criteria: criteria.selection.criteria.get(id),
        },
        targets: task.reconciliationTargets,
        relatedFixes: evidence.sameParent
          ? [...tasks.values()].flatMap((peer) =>
              peer !== task &&
              peer.predecessor.round?.matchesCommit &&
              peer.predecessor.round.target.toCommit === evidence.delta.fromCommit &&
              peer.predecessor.round.diffHash === predecessor.round?.diffHash
                ? peer.reconciliationTargets.map(({ finding }) => finding.title)
                : [],
            )
          : undefined,
        accepted: result.accepted,
        dispositions: task.verification.dispositions,
      }),
    );
  }
  return verifications;
}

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
  const resume = options.continuation?.resume;

  if (!options.continuation || (resume && !resume.parentCheckpointId)) {
    return { kind: "ready", criteriaDigests, criteriaIdentities };
  }
  const criteriaChanges = new Map<string, ReviewCriteriaChange[]>();
  for (const [taskId, task] of options.continuation.tasks) {
    const current = criteriaIdentities.get(taskId);
    if (!current || !task.criteriaIdentity) return continuationCriteriaError(options, taskId);
    criteriaChanges.set(taskId, diffReviewCriteria(task.criteriaIdentity, current));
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
      signal: options.signal,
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
  const resume = options.continuation?.resume;
  if (
    resume &&
    continuation.criteriaDigests.get(resume.assignment.task.id) !== resume.criteriaDigest
  ) {
    const warning = await options.workspace.cleanup();
    return {
      kind: "invalid",
      reason: reviewWorkspaceCleanupReason(
        "The original Review criteria or instruction files have changed. Start a fresh review.",
        warning,
      ),
    };
  }
  return {
    kind: "ready",
    selection,
    criteriaDigests: continuation.criteriaDigests,
    criteriaIdentities: continuation.criteriaIdentities,
    ...(continuation.criteriaChanges ? { criteriaChanges: continuation.criteriaChanges } : {}),
  };
}
