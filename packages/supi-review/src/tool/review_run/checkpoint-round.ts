import type { ResolvedReviewTarget } from "../../types.ts";
import { REVIEW_CHECKPOINT_VERSION, stableJson } from "./checkpoint.ts";
import type { ReviewCheckpoint, ReviewTaskAssignment } from "./checkpoint-types.ts";
import { isRecord } from "./submission-fields.ts";

/** Normalize the assignment target, including the legacy checkpoint representation. */
export function normalizeResolvedTarget(value: unknown): ResolvedReviewTarget {
  if (!isRecord(value)) throw new Error("Invalid resolved Review Target.");
  const raw = value;
  if (
    typeof raw.toCommit !== "string" ||
    !raw.toCommit ||
    raw.toCommit.length > 128 ||
    typeof raw.includeUncommittedChanges !== "boolean" ||
    (raw.fromCommit !== undefined &&
      (typeof raw.fromCommit !== "string" || !raw.fromCommit || raw.fromCommit.length > 128))
  ) {
    throw new Error("Invalid resolved Review Target.");
  }
  return {
    ...(raw.fromCommit === undefined ? {} : { fromCommit: raw.fromCommit }),
    toCommit: raw.toCommit,
    includeUncommittedChanges: raw.includeUncommittedChanges,
  };
}

/** Require full object IDs when restoring a saved target. */
export function validEndpoints(target: ResolvedReviewTarget): boolean {
  const commit = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
  if (!commit.test(target.toCommit)) return false;
  if (!target.fromCommit) return !target.includeUncommittedChanges;
  return commit.test(target.fromCommit) && target.fromCommit.length === target.toCommit.length;
}

function validMatch(target: ResolvedReviewTarget, matches: boolean, changes: unknown): boolean {
  if (!target.includeUncommittedChanges) return matches;
  if (target.fromCommit !== target.toCommit) return true;
  return Array.isArray(changes) && matches === (changes.length === 0);
}

/** Restore only recorded round evidence that agrees with the enclosing batch and pinned base. */
export function validateRound(
  raw: Record<string, unknown>,
  assignment: ReviewTaskAssignment,
  snapshot: unknown,
): Pick<ReviewCheckpoint, "version" | "round"> | { error: string } {
  const invalid = { error: "Saved Review checkpoint snapshot is invalid." };
  const round = raw.round;
  if (raw.version === 2) return round === undefined ? { version: 2 } : invalid;
  if (raw.version !== 3 && raw.version !== REVIEW_CHECKPOINT_VERSION) {
    return { error: "Saved Review context uses an unsupported checkpoint version." };
  }
  if (!isRecord(round) || !isRecord(snapshot)) return invalid;
  let target: ResolvedReviewTarget;
  try {
    target = normalizeResolvedTarget(round.target);
  } catch {
    return invalid;
  }
  if (
    !validEndpoints(target) ||
    (assignment.task.mode === "change" &&
      (!target.fromCommit || target.fromCommit !== assignment.resolvedTarget.fromCommit)) ||
    (raw.parentCheckpointId === null &&
      stableJson(target) !== stableJson(assignment.resolvedTarget)) ||
    stableJson(target) !== stableJson(snapshot.target) ||
    typeof round.diffHash !== "string" ||
    !/^[0-9a-f]{64}$/u.test(round.diffHash) ||
    round.diffHash !== snapshot.diffHash ||
    typeof round.lastFullCheckpointId !== "string" ||
    (!(
      raw.version === REVIEW_CHECKPOINT_VERSION &&
      isRecord(raw.result) &&
      raw.result.assessment === "verification"
    ) &&
      round.lastFullCheckpointId !== raw.checkpointId) ||
    typeof round.matchesCommit !== "boolean" ||
    !validMatch(target, round.matchesCommit, snapshot.changes)
  )
    return invalid;
  return {
    version: raw.version,
    round: {
      target,
      diffHash: round.diffHash,
      matchesCommit: round.matchesCommit,
      lastFullCheckpointId: round.lastFullCheckpointId,
    },
  };
}
