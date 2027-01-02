import type { ReviewCriteriaChange, ReviewCriteriaIdentity } from "../../criteria-types.ts";
import type { TaskCriteria } from "../../target/criteria.ts";
import { resolveReviewCriteria } from "../../target/criteria.ts";
import { buildReviewCriteriaIdentity, diffReviewCriteria } from "../../target/criteria-changes.ts";
import type { ReviewInstructionFiles } from "../../target/instruction-files.ts";
import type { ReviewInput, ReviewScope, ReviewSnapshot } from "../../types.ts";
import type { ReviewWorkspace } from "../../workspace/review-workspace.ts";
import { reviewCriteriaDigest } from "./checkpoint.ts";
import { assertVerificationAllowed } from "./checkpoint-carry.ts";
import type { ReviewRunContinuation, ReviewTaskContinuation } from "./checkpoint-types.ts";
import { buildVerificationDelta, type VerificationReplay } from "./verification-delta.ts";
import { VERIFICATION_UNAVAILABLE_PREFIX } from "./verification-messages.ts";
import { prepareVerification } from "./verification-protocol.ts";
import type { RunReviewInput } from "./workflow.ts";

function peerFindings(tasks: ReviewRunContinuation["tasks"], task: ReviewTaskContinuation) {
  const prior = task.predecessor.round;
  return [...tasks.values()].flatMap((peer) => {
    const round = peer.predecessor.round;
    if (
      peer === task ||
      !round?.matchesCommit ||
      round.target.toCommit !== prior?.target.toCommit ||
      round.target.fromCommit !== prior.target.fromCommit ||
      round.diffHash !== prior.diffHash
    )
      return [];
    return peer.reconciliationTargets.map(({ finding }) => finding);
  });
}

function allowsReplay(continuation: ReviewRunContinuation) {
  if (!continuation.batchVerification && !continuation.resume?.snapshot.replayTree) return false;
  return [...continuation.tasks.values()].every(
    ({ verification, predecessor: { result } }) =>
      verification &&
      result.assessment !== "verification" &&
      result.criteriaCoverage.status === "complete",
  );
}

/** Validate every requested verification against the frozen index before any bootstrap or fan-out. */
export async function prepareVerifications(
  input: RunReviewInput,
  snapshot: ReviewSnapshot,
  workspace: ReviewWorkspace,
  criteria: Awaited<ReturnType<typeof resolvePreparedCriteria>>,
) {
  const verifications = new Map<string, ReturnType<typeof prepareVerification>>();
  if (!input.continuation) return { verifications, replayTree: undefined };
  const { tasks, resume } = input.continuation;
  const allowReplay = allowsReplay(input.continuation);
  let batchReplay: VerificationReplay | undefined;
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
      batchReplay,
      allowReplay,
      signal: input.signal,
    }).catch(() => {
      // Git diagnostics may contain private workspace paths or target content.
      throw new Error("Could not reconstruct the Verification Delta.");
    });
    if (evidence.kind !== "ready")
      throw new Error(`${VERIFICATION_UNAVAILABLE_PREFIX}${evidence.reason}`);
    batchReplay = evidence.replay;
    if (resume && resume.snapshot.replayTree !== batchReplay?.tree)
      throw new Error("The original replay changed. Start a fresh review.");
    verifications.set(
      id,
      prepareVerification({
        evidence,
        assignment,
        model: { canonicalId: input.reviewers.forTask(id).modelId },
        context: resume?.inspection.context ?? task.baseContext,
        resume: resume?.inspection,
        cwd: workspace.cwd,
        workspace: {
          dependencyBootstrapRan: Boolean(input.bootstrapCommand?.trim()),
          targetDiff: workspace.targetDiff,
          instructionFiles: criteria.selection.instructionFiles,
          criteria: criteria.selection.criteria.get(id),
        },
        targets: task.reconciliationTargets,
        relatedFixes:
          evidence.sameParent || evidence.replay ? peerFindings(tasks, task) : undefined,
        accepted: result.accepted,
        dispositions: task.verification.dispositions,
      }),
    );
  }
  return { verifications, replayTree: batchReplay?.tree };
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

/** Criteria identity of every task and its differences from the predecessor checkpoint. */
interface ContinuationCriteria {
  criteriaDigests: Map<string, string>;
  criteriaIdentities: Map<string, ReviewCriteriaIdentity>;
  criteriaChanges?: Map<string, ReviewCriteriaChange[]>;
}

export function resolveContinuationCriteria(options: {
  readonly continuation?: ReviewRunContinuation;
  readonly review: ReviewInput;
  readonly selection: {
    readonly criteria: ReadonlyMap<string, TaskCriteria>;
    readonly instructionFiles: ReviewInstructionFiles;
  };
  readonly computeDigests: boolean;
}): ContinuationCriteria {
  if (!options.continuation && !options.computeDigests) {
    return { criteriaDigests: new Map(), criteriaIdentities: new Map() };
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
    return { criteriaDigests, criteriaIdentities };
  }
  const criteriaChanges = new Map<string, ReviewCriteriaChange[]>();
  for (const [taskId, task] of options.continuation.tasks) {
    const current = criteriaIdentities.get(taskId);
    if (!current || !task.criteriaIdentity) throw missingCriteriaIdentity(taskId);
    criteriaChanges.set(taskId, diffReviewCriteria(task.criteriaIdentity, current));
  }
  if (criteriaChanges.size === 0) {
    throw missingCriteriaIdentity(options.review.tasks[0]?.id ?? "unknown");
  }
  return { criteriaDigests, criteriaIdentities, criteriaChanges };
}

function missingCriteriaIdentity(taskId: string): Error {
  return new Error(
    `Review Task "${taskId}" cannot continue without its saved Review Criteria identity; start a fresh review.`,
  );
}

/** Resolve the frozen criteria of every task; throws the reason when the Review cannot start. */
export async function resolvePreparedCriteria(options: {
  /** Frozen after state. */
  readonly root: string;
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
  ContinuationCriteria & { selection: Awaited<ReturnType<typeof resolveReviewCriteria>> }
> {
  const { continuation, review } = options;
  const selection = await resolveReviewCriteria({
    root: options.root,
    cwd: options.cwd,
    review,
    scope: options.scope,
    trust: options.trust,
    projectProfileIds: options.projectProfileIds,
    requiredProjectProfileIds: requiredProjectProfileIds(continuation, review),
    snapshot: options.snapshot,
    signal: options.signal,
  });
  const criteria = resolveContinuationCriteria({
    ...(continuation ? { continuation } : {}),
    review,
    selection,
    computeDigests: options.capture === true,
  });
  const resume = continuation?.resume;
  if (resume && criteria.criteriaDigests.get(resume.assignment.task.id) !== resume.criteriaDigest) {
    throw new Error(
      "The original Review criteria or instruction files have changed. Start a fresh review.",
    );
  }
  return { selection, ...criteria };
}
