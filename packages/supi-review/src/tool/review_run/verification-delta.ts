import type { ReviewCriteriaIdentity } from "../../criteria-types.ts";
import { runGit, runGitAllowExit, runGitBuffer, runGitWithInput } from "../../git-command.ts";
import { buildReviewChanges, createDiffAccumulator } from "../../target/change-metadata.ts";
import { diffReviewCriteria } from "../../target/criteria-changes.ts";
import { DIFF_FLAGS } from "../../target/diff.ts";
import type { ReviewSnapshot } from "../../types.ts";
import type { ReviewWorkspace } from "../../workspace/review-workspace.ts";
import { stableJson } from "./checkpoint.ts";
import type { ReviewCheckpoint, ReviewTaskAssignment } from "./checkpoint-types.ts";

interface VerificationInput {
  readonly predecessor: Pick<ReviewCheckpoint, "assignment" | "round" | "criteriaIdentity">;
  readonly assignment: ReviewTaskAssignment;
  readonly snapshot: ReviewSnapshot;
  readonly workspace: ReviewWorkspace;
  readonly criteriaIdentity: ReviewCriteriaIdentity;
  readonly signal?: AbortSignal;
}

function compatibleAssignment({ assignment, predecessor, snapshot }: VerificationInput): boolean {
  return (
    assignment.task.mode === "change" &&
    assignment.repositoryRoot === snapshot.repositoryRoot &&
    assignment.resolvedTarget.fromCommit === snapshot.target.fromCommit &&
    stableJson(assignment) === stableJson(predecessor.assignment)
  );
}

function verifiedIntegration({ snapshot, workspace }: VerificationInput): boolean {
  const { receipt } = workspace;
  const { target, changes, diffHash } = snapshot;
  return (
    receipt.status === "verified" &&
    receipt.fromCommit === target.fromCommit &&
    receipt.toCommit === target.toCommit &&
    receipt.includeUncommittedChanges === target.includeUncommittedChanges &&
    receipt.expectedDiffHash === diffHash &&
    receipt.observedDiffHash === diffHash &&
    receipt.changedPathCount === changes.length &&
    changes.length > 0
  );
}

/** The verified workspace stages the entire after state, including non-ignored new files. */
async function frozenChanges(cwd: string, from: string, signal?: AbortSignal) {
  const diff = (format: string) =>
    runGit(cwd, ["diff", ...DIFF_FLAGS, "--cached", format, "-z", from, "--"], undefined, signal);
  const [names, stats] = await Promise.all([diff("--name-status"), diff("--numstat")]);
  return buildReviewChanges(names, stats);
}

function requireFull(reason: string) {
  return { kind: "full_review_required", reason } as const;
}

/** Reconstruct A→B even for a clean filesystem round: a stored equality flag alone is not proof. */
async function predecessorHash(cwd: string, base: string, tip: string, signal?: AbortSignal) {
  const patch = await runGitBuffer(
    cwd,
    ["diff", ...DIFF_FLAGS, base, tip, "--"],
    undefined,
    signal,
  );
  const digest = createDiffAccumulator();
  digest.append(patch);
  return digest.finish(0).diffHash;
}

/** Build advisory evidence before bootstrap or reviewer dispatch, never from the caller's index. */
export async function buildVerificationDelta(input: VerificationInput) {
  const { predecessor, snapshot, workspace, signal } = input;
  signal?.throwIfAborted();
  if (!compatibleAssignment(input)) return requireFull("Incompatible change assignment.");
  if (!verifiedIntegration(input)) return requireFull("Missing verified integration change.");
  const { round } = predecessor;
  if (!round?.matchesCommit) return requireFull("No exact predecessor commit.");
  const { fromCommit: base, toCommit: fromCommit } = round.target;
  if (!base || base !== snapshot.target.fromCommit) return requireFull("Different review base.");
  const { cwd } = workspace;
  const tip = snapshot.target.toCommit;
  // Missing objects are normal batch output. Fatal Git errors must remain execution failures.
  const commits = [base, fromCommit, tip];
  const objects = await runGitWithInput(
    cwd,
    ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
    `${commits.join("\n")}\n`,
    { signal },
  );
  if (objects.trimEnd() !== commits.map((id) => `${id} commit`).join("\n")) {
    return requireFull("Missing review commit.");
  }
  const common = await runGitAllowExit(cwd, ["merge-base", fromCommit, tip], [1], { signal });
  if (common.trim() !== fromCommit)
    return requireFull("Predecessor is not an ancestor of the target.");
  const hash = await predecessorHash(cwd, base, fromCommit, signal);
  if (hash !== round.diffHash)
    return requireFull("Predecessor patch does not match the reviewed snapshot.");
  const changes = await frozenChanges(cwd, fromCommit, signal);
  return {
    kind: "ready",
    integration: snapshot,
    delta: { fromCommit, changes },
    criteriaChanges: diffReviewCriteria(predecessor.criteriaIdentity, input.criteriaIdentity),
  } as const;
}
