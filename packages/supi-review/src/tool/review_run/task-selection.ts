import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { type Activity, RunConversationConflict } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewRunBatch } from "../../background/batch.ts";
import type { ReviewBatchOwner } from "../../background/owner.ts";
import { normalizeReviewInput } from "../../review-input.ts";
import type { ReviewInput, ReviewScope, ReviewTargetSpec, ReviewTask } from "../../types.ts";
import { AGENT_RESULT_TOOL_NAME } from "../names.ts";
import { expandVerification, FIX_CHECK_PREFIX } from "./batch-verification.ts";
import { stableJson } from "./checkpoint.ts";
import { assertVerificationAllowed } from "./checkpoint-carry.ts";
import type { ReviewRunContinuation, ReviewTaskContinuation } from "./checkpoint-types.ts";
import { type ResolvedReviewFollowUp, resolveReviewFollowUp } from "./follow-up.ts";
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

/** Prefer actionable collection guidance when a stripped checkpoint cannot be selected. */
export function selectReviewTasks(
  parsed: ParsedRunReviewInput,
  branch: readonly SessionEntry[],
  conversations: ReviewBatchOwner["conversations"],
): ResolvedReviewSelection {
  const expanded = expandVerification(parsed, branch);
  try {
    const selection = resolveReviewSelection(expanded, branch);
    if (!parsed.batchVerification || !selection.continuation) return selection;
    return { ...selection, continuation: { ...selection.continuation, batchVerification: true } };
  } catch (error) {
    const ids = followUpConversationIds(expanded);
    if (!ids.length) throw error;
    const inspected = conversations.inspect(branch);
    for (const id of ids) {
      const current = inspected.get(id);
      if (current?.activity)
        throw new Error(conflictMessage(id, current.activity, current.batch), { cause: error });
    }
    throw error;
  }
}

/** Translate shared admission failures, preserving the active inspection's resume guidance. */
export function reviewStartError(error: unknown) {
  if (!(error instanceof RunConversationConflict)) return error;
  const { conversationId, reason } = error;
  if (reason === "changed-parent")
    return new Error(
      `Review Follow-up for "${conversationId}" lost its preceding checkpoint on the active branch.`,
      { cause: error },
    );
  if (reason === "duplicate-target")
    return new Error(
      `Review conversation "${conversationId}" cannot be continued twice in one Review.`,
      { cause: error },
    );
  // Only this owner's reservations throw here. During preparation no batch exists yet.
  const batch = error.batch as ReviewRunBatch | undefined;
  return new Error(conflictMessage(conversationId, reason, batch), { cause: error });
}

function conflictMessage(
  conversationId: string,
  reason: Activity | "starting",
  batch?: ReviewRunBatch,
): string {
  if (reason === "starting")
    return "Another review is starting for this conversation. Wait for its result.";
  const resuming = batch?.data.checkpoints?.assembly.continuation?.resume;
  const conversation = `Review conversation "${conversationId}"`;
  if (reason === "busy")
    return resuming
      ? "A resume is already active for this inspection. Wait for its result."
      : `${conversation} already has an active Review Follow-up.`;
  if (batch?.mode === "foreground")
    return resuming
      ? "The resume result is being delivered. Wait for it to be stored before continuing."
      : `${conversation} has a Review Follow-up result that is not stored yet. Wait for it to be stored before continuing.`;
  const collect = batch
    ? `${AGENT_RESULT_TOOL_NAME} with batchId "${batch.handle.batchId}"`
    : AGENT_RESULT_TOOL_NAME;
  if (reason === "pending-collection")
    return resuming
      ? `The resume finished in the background. Collect its result with ${collect} before continuing.`
      : `${conversation} has completed background work. Collect it with ${collect} before continuing.`;
  return resuming
    ? `The resume result is not stored yet. Collect it again with ${collect} before continuing.`
    : `${conversation} has a Review Follow-up result that is not stored yet. Collect it with ${collect} before continuing.`;
}
