import type { ReviewCriteriaIdentity } from "../../criteria-types.ts";
import { runGit, runGitAllowExit, runGitBuffer, runGitWithInput } from "../../git-command.ts";
import { buildReviewChanges, createDiffAccumulator } from "../../target/change-metadata.ts";
import { diffReviewCriteria } from "../../target/criteria-changes.ts";
import { DIFF_FLAGS } from "../../target/diff.ts";
import type { ReviewSnapshot } from "../../types.ts";
import type { ReviewWorkspace } from "../../workspace/review-workspace.ts";
import { stableJson } from "./checkpoint.ts";
import type { ReviewCheckpoint, ReviewTaskAssignment } from "./checkpoint-types.ts";
import { EMPTY_CORRECTION_REASON, unavailable } from "./verification-messages.ts";
import { reconstructReplay } from "./verification-replay.ts";

/** A single batch shares Git evidence, never task criteria or reconciliation. */
export type VerificationReplay = Extract<
  Awaited<ReturnType<typeof reconstructReplay>>,
  { kind: "replayed" }
>;

interface VerificationInput {
  readonly predecessor: Pick<ReviewCheckpoint, "assignment" | "round" | "criteriaIdentity">;
  readonly assignment: ReviewTaskAssignment;
  readonly snapshot: ReviewSnapshot;
  readonly workspace: ReviewWorkspace;
  readonly criteriaIdentity: ReviewCriteriaIdentity;
  /** Complete saved full Review or the identical interrupted inspection only. */
  readonly allowReplay?: boolean;
  readonly batchReplay?: VerificationReplay;
  readonly signal?: AbortSignal;
}

function compatibleAssignment({ assignment, predecessor, snapshot }: VerificationInput): boolean {
  return (
    assignment.task.mode === "change" &&
    assignment.repositoryRoot === snapshot.repositoryRoot &&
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

/** For replacements, both complete parent lists must equal the single merge base. */
async function verificationHistory(
  { workspace, signal }: VerificationInput,
  previous: string,
  tip: string,
) {
  const { cwd } = workspace;
  const common = await runGitAllowExit(cwd, ["merge-base", previous, tip], [1], { signal });
  const parent = common.trim();
  if (parent === previous) return "ancestor";
  if (!parent || !workspace.matchesCommit) return "unsupported";
  const parents = await runGit(
    cwd,
    ["show", "--no-patch", "--no-show-signature", "--format=%P", previous, tip, "--"],
    undefined,
    signal,
  );
  return parents.trimEnd() === `${parent}\n${parent}` ? "sibling" : "unsupported";
}

function permitsReplay(
  { allowReplay, assignment, workspace, snapshot, batchReplay }: VerificationInput,
  base: string,
  previous: string,
) {
  const { target, requestedTarget } = snapshot;
  return (
    allowReplay &&
    workspace.matchesCommit &&
    !target.includeUncommittedChanges &&
    requestedTarget.committed?.from === target.fromCommit &&
    requestedTarget.committed?.to === target.toCommit &&
    base === assignment.resolvedTarget.fromCommit &&
    (!batchReplay ||
      (batchReplay.base === base &&
        batchReplay.previous === previous &&
        batchReplay.currentBase === target.fromCommit &&
        batchReplay.tip === target.toCommit))
  );
}

async function verificationEndpoints(input: VerificationInput) {
  const { predecessor, snapshot, workspace, signal } = input;
  signal?.throwIfAborted();
  if (!compatibleAssignment(input)) return unavailable("Incompatible change assignment.");
  if (!verifiedIntegration(input)) return unavailable("Missing verified integration change.");
  const { round } = predecessor;
  if (!round?.matchesCommit) return unavailable("No exact predecessor commit.");
  const { fromCommit: base, toCommit: fromCommit } = round.target;
  const currentBase = snapshot.target.fromCommit;
  const rebased = currentBase !== base;
  if (!base || !currentBase || (rebased && !permitsReplay(input, base, fromCommit)))
    return unavailable(
      "Different review base. Replay requires the full review's followUpId, complete criteria coverage and exact new base and tip hashes.",
    );
  const { cwd } = workspace;
  const tip = snapshot.target.toCommit;
  // Missing objects are normal batch output. Fatal Git errors must remain execution failures.
  const commits = {
    "reviewed base": base,
    "reviewed tip": fromCommit,
    ...(rebased && { "new base": currentBase }),
    "current tip": tip,
  };
  const objects = await runGitWithInput(
    cwd,
    ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
    `${Object.values(commits).join("\n")}\n`,
    { signal },
  );
  const rows = objects.trimEnd().split("\n");
  for (const [label, id] of Object.entries(commits)) {
    if (rows.shift() !== `${id} commit`)
      return unavailable(
        `Cannot verify the ${label} (${id}). Restore the commit and retry, or request a fresh full review.`,
      );
  }
  if (rows.length) throw new Error("Unexpected Git object check output.");
  return { kind: "available", base, currentBase, fromCommit, tip, rebased, round } as const;
}

/** Build advisory evidence before bootstrap or reviewer dispatch, never from the caller's index. */
export async function buildVerificationDelta(input: VerificationInput) {
  const endpoints = await verificationEndpoints(input);
  if (endpoints.kind === "unavailable") return endpoints;
  const { base, currentBase, fromCommit, tip, rebased, round } = endpoints;
  const {
    predecessor,
    snapshot,
    workspace: { cwd },
    signal,
  } = input;
  const history = rebased ? "replay" : await verificationHistory(input, fromCommit, tip);
  if (history === "unsupported")
    return unavailable("Expected an ancestor or exact tips with the same single parent.");
  const sameParent = history === "sibling";
  const hash = await predecessorHash(cwd, base, fromCommit, signal);
  if (hash !== round.diffHash)
    return unavailable("Predecessor patch does not match the reviewed snapshot.");
  const changes = await frozenChanges(cwd, fromCommit, signal);
  const criteriaChanges = diffReviewCriteria(predecessor.criteriaIdentity, input.criteriaIdentity);
  if ((sameParent || rebased) && criteriaChanges.length)
    return unavailable("Review criteria changed. Request a fresh full review.");
  const replay = rebased
    ? (input.batchReplay ??
      (await reconstructReplay({ cwd, base, previous: fromCommit, currentBase, tip, signal })))
    : undefined;
  if (replay?.kind === "unavailable") return replay;
  if (sameParent && !changes.length) return unavailable(EMPTY_CORRECTION_REASON);
  return {
    kind: "ready",
    sameParent,
    ...(replay && { replay }),
    integration: snapshot,
    delta: { fromCommit, changes },
    criteriaChanges,
  } as const;
}
