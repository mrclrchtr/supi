import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { normalizeReviewInput } from "../../review-input.ts";
import type { ReviewInput, ReviewScope, ReviewTargetSpec, ReviewTask } from "../../types.ts";
import { expandVerification, FIX_CHECK_PREFIX } from "./batch-verification.ts";
import { stableJson } from "./checkpoint.ts";
import { assertVerificationAllowed } from "./checkpoint-carry.ts";
import type { ReviewRunContinuation, ReviewTaskContinuation } from "./checkpoint-types.ts";
import {
  type ResolvedReviewFollowUp,
  type ReviewAdvanceClaim,
  type ReviewFollowUpClaims,
  resolveReviewFollowUp,
} from "./follow-up.ts";
import type { ParsedRunReviewInput } from "./input-schema.ts";
import { ConsumedResumeError, resolveResume } from "./resume.ts";

/** Fresh and continued Review Tasks resolved together for one Review run. */
export interface ResolvedReviewSelection {
  readonly target: ReviewTargetSpec;
  readonly review: ReviewInput;
  readonly scope: ReviewScope;
  /** Present when at least one task continues a saved Review conversation. */
  readonly continuation?: ReviewRunContinuation;
}

interface ResolvedTaskEntry {
  readonly task: ReviewTask;
  readonly resolution?: ResolvedReviewFollowUp;
  readonly verification?: ReviewTaskContinuation["verification"];
}

interface ContinuedBatchMetadata {
  readonly repositoryRoot: string;
  readonly sharedContext?: string;
  readonly scope: ReviewScope;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveTaskEntries(
  parsed: ParsedRunReviewInput,
  branch: readonly SessionEntry[],
): ResolvedTaskEntry[] {
  const entries: ResolvedTaskEntry[] = [];
  for (const selection of parsed.tasks) {
    if (selection.kind === "fresh") {
      entries.push({ task: selection.task });
      continue;
    }
    if (selection.conversationId.startsWith(FIX_CHECK_PREFIX))
      throw new Error("Use verify with followUpId for batch Fix Verification, not conversationId.");
    const resolution = resolveReviewFollowUp({
      branch,
      conversationId: selection.conversationId,
      sharedContext: { provided: parsed.sharedContextProvided, value: parsed.sharedContext },
      scope: { provided: parsed.scopeProvided, value: parsed.scope },
    });
    if (resolution.kind === "invalid") throw new Error(resolution.reason);
    if (
      selection.kind === "verification" &&
      selection.expected &&
      (selection.expected.checkpointId !== resolution.parentCheckpointId ||
        selection.expected.taskId !== resolution.assignment.task.id)
    )
      throw new Error(`Stale Fix Verification checkpoint for ${selection.expected.taskId}.`);
    const verification = selection.kind === "verification" ? selection.verification : undefined;
    if (verification) assertVerificationAllowed(resolution.predecessor);
    entries.push({ task: resolution.assignment.task, resolution, verification });
  }
  return entries;
}

function compatibilityConflict(
  resolution: ResolvedReviewFollowUp,
  metadata: ContinuedBatchMetadata,
): string | undefined {
  const assignment = resolution.assignment;
  if ((assignment.sharedContext ?? null) !== (metadata.sharedContext ?? null)) {
    return "Review Follow-ups in one Review must preserve the same shared context.";
  }
  if (stableJson(resolution.assignment.scope) !== stableJson(metadata.scope)) {
    return "Review Follow-ups in one Review must preserve the same Review Scope.";
  }
  if (assignment.repositoryRoot !== metadata.repositoryRoot) {
    return "Review Follow-ups in one Review must target the same repository.";
  }
  return undefined;
}

function resolveBatchMetadata(
  entries: readonly ResolvedTaskEntry[],
): ContinuedBatchMetadata | undefined {
  let metadata: ContinuedBatchMetadata | undefined;
  for (const { resolution } of entries) {
    if (!resolution) continue;
    if (!metadata) {
      metadata = {
        repositoryRoot: resolution.assignment.repositoryRoot,
        ...(resolution.assignment.sharedContext !== undefined
          ? { sharedContext: resolution.assignment.sharedContext }
          : {}),
        scope: resolution.assignment.scope,
      };
      continue;
    }
    const conflict = compatibilityConflict(resolution, metadata);
    if (conflict) throw new Error(conflict);
  }
  return metadata;
}

function normalizeTaskSelection(
  parsed: ParsedRunReviewInput,
  entries: readonly ResolvedTaskEntry[],
  metadata: ContinuedBatchMetadata | undefined,
): { readonly review: ReviewInput; readonly scope: ReviewScope } {
  try {
    const selectedSharedContext = metadata ? metadata.sharedContext : parsed.sharedContext;
    const review = normalizeReviewInput({
      ...(selectedSharedContext !== undefined ? { sharedContext: selectedSharedContext } : {}),
      tasks: entries.map(({ task }) => task),
    });
    return { review, scope: metadata ? metadata.scope : parsed.scope };
  } catch (error) {
    throw error instanceof Error ? error : new Error(errorMessage(error));
  }
}

function continuationFor(
  entries: readonly ResolvedTaskEntry[],
  repositoryRoot: string,
): ReviewRunContinuation {
  const tasks = new Map<string, ReviewTaskContinuation>();
  for (const entry of entries) {
    const resolution = entry.resolution;
    if (!resolution) continue;
    tasks.set(resolution.assignment.task.id, {
      conversationId: resolution.conversationId,
      ...(entry.verification && { verification: entry.verification }),
      parentCheckpointId: resolution.parentCheckpointId,
      predecessor: resolution.predecessor,
      baseContext: resolution.baseContext,
      assignment: resolution.assignment,
      reconciliationTargets: resolution.reconciliationTargets,
      criteriaIdentity: resolution.criteriaIdentity,
      nextFindingNumber: resolution.nextFindingNumber,
    });
  }
  return { repositoryRoot, tasks };
}

function followUpConversationIds(parsed: ParsedRunReviewInput): string[] {
  return parsed.tasks.flatMap((task) => (task.kind === "fresh" ? [] : [task.conversationId]));
}

/**
 * Resolve fresh and continued task selections together against the active parent branch.
 * Follow-ups must agree on repository, Review Scope and shared context; fresh siblings inherit
 * the batch scope and shared context without receiving any saved history or checkpoint.
 */
function resolveReviewSelection(
  parsed: ParsedRunReviewInput,
  branch: readonly SessionEntry[],
): ResolvedReviewSelection {
  if (parsed.resumeId) {
    try {
      return resolveResume(parsed.resumeId, branch);
    } catch (error) {
      if (error instanceof ConsumedResumeError) throw error;
      throw new Error(`Resume unavailable: ${errorMessage(error)} Start a fresh review.`, {
        cause: error,
      });
    }
  }
  const entries = resolveTaskEntries(parsed, branch);
  const metadata = resolveBatchMetadata(entries);
  const { review, scope } = normalizeTaskSelection(parsed, entries, metadata);
  const continuation = metadata ? continuationFor(entries, metadata.repositoryRoot) : undefined;
  return {
    target: parsed.target,
    review,
    scope,
    ...(continuation ? { continuation } : {}),
  };
}

/**
 * Resolve one parsed request, preferring a pending follow-up claim when its collection has not
 * saved a checkpoint yet so a stripped or concurrent read reports the blocking claim.
 */
export function resolveSelectionWithPendingClaims(
  parsed: ParsedRunReviewInput,
  branch: readonly SessionEntry[],
  followUpClaims: ReviewFollowUpClaims,
): ResolvedReviewSelection {
  const expanded = expandVerification(parsed, branch);
  try {
    return resolveReviewSelection(expanded, branch);
  } catch (error) {
    for (const conversationId of followUpConversationIds(expanded)) {
      const reason = followUpClaims.pendingReason(conversationId, branch);
      if (reason) throw new Error(reason, { cause: error });
    }
    throw error;
  }
}

/** One saved conversation reserved for a task of this run. */
export interface AcquiredFollowUpClaim {
  readonly taskId: string;
  readonly claim: ReviewAdvanceClaim;
}

/** Reserve every conversation that the selection continues or resumes. */
export function acquireFollowUpClaims(input: {
  readonly followUpClaims: ReviewFollowUpClaims;
  readonly selection: ResolvedReviewSelection;
  readonly callId: string;
  readonly branch: readonly SessionEntry[];
  readonly mode?: "foreground" | "background";
}): AcquiredFollowUpClaim[] {
  const continuation = input.selection.continuation;
  const followUps: [string, { conversationId: string }][] = continuation?.resume
    ? [[continuation.resume.assignment.task.id, continuation.resume]]
    : [...(continuation?.tasks.entries() ?? [])];
  if (followUps.length === 0) return [];
  const claimed = input.followUpClaims.beginMany({
    resume: Boolean(continuation?.resume),
    conversationIds: followUps.map(([, followUp]) => followUp.conversationId),
    callId: input.callId,
    branch: input.branch,
    ...(input.mode ? { mode: input.mode } : {}),
  });
  const acquired: AcquiredFollowUpClaim[] = [];
  for (const [taskId, followUp] of followUps) {
    const claim = claimed.get(followUp.conversationId);
    if (!claim) throw new Error("Review Follow-up claims could not be acquired.");
    acquired.push({ taskId, claim });
  }
  return acquired;
}
