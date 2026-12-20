import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { normalizeReviewInput } from "../../review-input.ts";
import type { ReviewInput, ReviewScope, ReviewTargetSpec, ReviewTask } from "../../types.ts";
import { stableJson } from "./checkpoint.ts";
import { assertVerificationAllowed } from "./checkpoint-carry.ts";
import type { ReviewRunContinuation, ReviewTaskContinuation } from "./checkpoint-types.ts";
import {
  type ResolvedReviewFollowUp,
  type ReviewFollowUpClaims,
  resolveReviewFollowUp,
} from "./follow-up.ts";
import type { ParsedRunReviewInput } from "./input-schema.ts";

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
    const resolution = resolveReviewFollowUp({
      branch,
      conversationId: selection.conversationId,
      sharedContext: { provided: parsed.sharedContextProvided, value: parsed.sharedContext },
      scope: { provided: parsed.scopeProvided, value: parsed.scope },
    });
    if (resolution.kind === "invalid") throw new Error(resolution.reason);
    entries.push({ task: resolution.assignment.task, resolution });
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

/** Internal opt-in keyed by saved conversation, not by caller-supplied task id. */
export type VerificationRequests = ReadonlyMap<
  string,
  NonNullable<ReviewTaskContinuation["verification"]>
>;

/** Never silently replace a rejected verification with a paid full reassessment. */
export function applyVerificationRequests(
  selection: ResolvedReviewSelection,
  requests: VerificationRequests,
): ResolvedReviewSelection {
  if (!requests.size) return selection;
  const continuation = selection.continuation;
  const tasks = new Map(continuation?.tasks);
  const pending = new Map(requests);
  for (const [id, task] of tasks) {
    const verification = pending.get(task.conversationId);
    if (!verification) continue;
    assertVerificationAllowed(task.predecessor);
    pending.delete(task.conversationId);
    tasks.set(id, { ...task, verification });
  }
  if (!continuation || pending.size) throw new Error("Unknown verification conversation.");
  return { ...selection, continuation: { ...continuation, tasks } };
}

function followUpConversationIds(parsed: ParsedRunReviewInput): string[] {
  return parsed.tasks.flatMap((task) => (task.kind === "follow-up" ? [task.conversationId] : []));
}

/**
 * Resolve fresh and continued task selections together against the active parent branch.
 * Follow-ups must agree on repository, Review Scope and shared context; fresh siblings inherit
 * the batch scope and shared context without receiving any saved history or checkpoint.
 */
export function resolveReviewSelection(
  parsed: ParsedRunReviewInput,
  branch: readonly SessionEntry[],
): ResolvedReviewSelection {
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
  try {
    return resolveReviewSelection(parsed, branch);
  } catch (error) {
    for (const conversationId of followUpConversationIds(parsed)) {
      const reason = followUpClaims.pendingReason(conversationId, branch);
      if (reason) throw new Error(reason, { cause: error });
    }
    throw error;
  }
}
