import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { type AgentRunContext, extendContext } from "@mrclrchtr/supi-agent-runtime/api";
import { formatFindingReference } from "../../reconciliation-types.ts";
import { normalizeReviewInput } from "../../review-input.ts";
import { normalizeReviewScope } from "../../review-scope.ts";
import { normalizeReviewTarget } from "../../target/input.ts";
import type {
  ResolvedReviewTarget,
  ReviewScope,
  ReviewTargetSpec,
  ReviewTask,
} from "../../types.ts";
import { AGENT_RESULT_TOOL_NAME, REVIEW_RUN_TOOL_NAME } from "../names.ts";
import { REVIEW_CHECKPOINT_VERSION, REVIEW_CONVERSATION_PREFIX, stableJson } from "./checkpoint.ts";
import { validateStoredPredecessorReconciliation } from "./checkpoint-reconciliation.ts";
import { canonicalResult, validateCheckpointResult } from "./checkpoint-result.ts";
import type { ReviewCheckpoint, ReviewTaskAssignment } from "./checkpoint-types.ts";
import { validateStoredCriteriaIdentity } from "./criteria-identity-record.ts";
import { isRecord } from "./submission-fields.ts";

/** Foreground review delivery and background collection both save checkpoints. */
const CHECKPOINT_TOOL_NAMES = new Set([REVIEW_RUN_TOOL_NAME, AGENT_RESULT_TOOL_NAME]);

/** One saved Review conversation discovered on the active parent branch. */
export interface SavedReviewConversation {
  readonly conversationId: string;
  readonly latest?: ReviewCheckpoint;
  readonly context?: AgentRunContext;
  readonly unavailableReason?: string;
}

interface MutableReviewConversation {
  conversationId: string;
  latest?: ReviewCheckpoint;
  context?: AgentRunContext;
  unavailableReason?: string;
}

interface StoredReviewCheckpoint {
  readonly record: ReviewCheckpoint;
  readonly context: AgentRunContext;
}

interface ReviewCheckpointIndex {
  readonly conversations: Map<string, MutableReviewConversation>;
  readonly checkpoints: Map<string, StoredReviewCheckpoint>;
  readonly checkpointIds: Set<string>;
}

/** Read and validate Review checkpoint ancestry from one raw active parent branch. */
export function readSavedReviewConversations(branch: readonly SessionEntry[]): {
  conversations: readonly SavedReviewConversation[];
  checkpointIds: ReadonlySet<string>;
} {
  const index: ReviewCheckpointIndex = {
    conversations: new Map(),
    checkpoints: new Map(),
    checkpointIds: new Set(),
  };
  for (const entry of branch) {
    for (const result of storedReviewResults(entry)) processStoredResult(index, result);
  }
  return {
    conversations: [...index.conversations.values()],
    checkpointIds: index.checkpointIds,
  };
}

function storedReviewResults(entry: SessionEntry): Record<string, unknown>[] {
  if (entry.type !== "message" || entry.message.role !== "toolResult") return [];
  if (entry.message.isError || !CHECKPOINT_TOOL_NAMES.has(entry.message.toolName)) return [];
  const details = entry.message.details;
  if (!isRecord(details) || !Array.isArray(details.results)) return [];
  return details.results.filter(
    (result): result is Record<string, unknown> => isRecord(result) && "checkpoint" in result,
  );
}

function processStoredResult(index: ReviewCheckpointIndex, result: Record<string, unknown>): void {
  const raw = isRecord(result.checkpoint) ? result.checkpoint : undefined;
  const conversationId =
    typeof raw?.conversationId === "string"
      ? raw.conversationId
      : typeof result.conversationId === "string"
        ? result.conversationId
        : undefined;
  if (!conversationId) return;
  const conversation = getConversation(index, conversationId);
  const shape = validateCheckpointShape(result, conversationId);
  if (typeof raw?.checkpointId === "string") index.checkpointIds.add(raw.checkpointId);
  if ("error" in shape) {
    invalidate(conversation, shape.error);
    return;
  }
  const checkpoint = shape.record;
  if (skipRepeatedCheckpoint(index, conversation, checkpoint)) return;
  if (conversation.unavailableReason) return;
  const parent = resolveParentContext(index, conversation, checkpoint);
  if ("error" in parent) {
    invalidate(conversation, parent.error);
    return;
  }
  saveCheckpoint(index, conversation, checkpoint, parent.context);
}

function getConversation(
  index: ReviewCheckpointIndex,
  conversationId: string,
): MutableReviewConversation {
  let conversation = index.conversations.get(conversationId);
  if (!conversation) {
    conversation = { conversationId };
    index.conversations.set(conversationId, conversation);
  }
  return conversation;
}

function skipRepeatedCheckpoint(
  index: ReviewCheckpointIndex,
  conversation: MutableReviewConversation,
  checkpoint: ReviewCheckpoint,
): boolean {
  const repeated = index.checkpoints.get(checkpoint.checkpointId);
  if (!repeated) return false;
  if (stableJson(repeated.record) !== stableJson(checkpoint)) {
    invalidate(conversation, "Saved Review context contains a conflicting checkpoint record.");
  }
  return true;
}

function resolveParentContext(
  index: ReviewCheckpointIndex,
  conversation: MutableReviewConversation,
  checkpoint: ReviewCheckpoint,
): { context?: AgentRunContext } | { error: string } {
  const prior = conversation.latest;
  if (checkpoint.parentCheckpointId === null) {
    if (prior) return { error: "Saved Review context has an incomplete checkpoint ancestry." };
    const reconciliationError = validateStoredPredecessorReconciliation(undefined, checkpoint);
    if (reconciliationError) return { error: reconciliationError };
    const numberingError = validateFindingNumbering(undefined, checkpoint);
    return numberingError ? { error: numberingError } : {};
  }
  const parent = index.checkpoints.get(checkpoint.parentCheckpointId);
  if (
    !parent ||
    parent.record.conversationId !== checkpoint.conversationId ||
    prior?.checkpointId !== checkpoint.parentCheckpointId
  ) {
    return { error: "Saved Review context refers to a missing, stale, or off-branch checkpoint." };
  }
  if (stableJson(parent.record.assignment) !== stableJson(checkpoint.assignment)) {
    return { error: "Saved Review context changes its original assignment." };
  }
  const reconciliationError = validateStoredPredecessorReconciliation(parent.record, checkpoint);
  if (reconciliationError) return { error: reconciliationError };
  const numberingError = validateFindingNumbering(parent.record, checkpoint);
  if (numberingError) return { error: numberingError };
  return { context: parent.context };
}

function validateFindingNumbering(
  parent: ReviewCheckpoint | undefined,
  child: ReviewCheckpoint,
): string | undefined {
  const start = parent ? parent.result.nextFindingNumber : 1;
  const expected = child.result.findings.map((_, index) => formatFindingReference(start + index));
  const references = child.result.findingReferences;
  if (
    expected.length !== references.length ||
    expected.some((reference, index) => references[index] !== reference) ||
    child.result.nextFindingNumber !== start + child.result.findings.length
  ) {
    return "Saved Review context has inconsistent finding references or numbering.";
  }
  return undefined;
}

function saveCheckpoint(
  index: ReviewCheckpointIndex,
  conversation: MutableReviewConversation,
  checkpoint: ReviewCheckpoint,
  parentContext: AgentRunContext | undefined,
): void {
  try {
    const context = extendContext(parentContext, checkpoint);
    index.checkpoints.set(checkpoint.checkpointId, { record: checkpoint, context });
    conversation.latest = checkpoint;
    conversation.context = context;
  } catch {
    invalidate(conversation, "Saved Review context entries are invalid or incomplete.");
  }
}

function invalidate(conversation: MutableReviewConversation, reason: string): void {
  conversation.unavailableReason = reason;
}

function validateCheckpointShape(
  result: Record<string, unknown>,
  expectedConversationId: string,
): { record: ReviewCheckpoint } | { error: string } {
  if (!isRecord(result.checkpoint)) {
    return { error: "Saved Review context record is invalid." };
  }
  const raw = result.checkpoint;
  if (raw.version !== REVIEW_CHECKPOINT_VERSION) {
    return { error: "Saved Review context uses an unsupported checkpoint version." };
  }
  if (
    !validCheckpointHeader(raw, result, expectedConversationId) ||
    raw.runStatus !== "completed" ||
    result.status !== "completed"
  ) {
    return { error: "Saved Review context record is invalid." };
  }
  const assignment = validateAssignment(raw.assignment, raw.taskId as string);
  if ("error" in assignment) return assignment;
  const criteriaIdentity = validateStoredCriteriaIdentity(raw.criteriaIdentity);
  if ("error" in criteriaIdentity) return criteriaIdentity;
  if ((criteriaIdentity.identity.profile?.id ?? undefined) !== assignment.assignment.task.profile) {
    return { error: "Saved Review checkpoint criteria identity does not match its assignment." };
  }
  const checkpointResult = validateCheckpointResult(raw.result, false, true);
  if ("error" in checkpointResult) return checkpointResult;
  const storedResult = validateCheckpointResult(result, true, false);
  if ("error" in storedResult) return storedResult;
  if (canonicalResult(checkpointResult.result) !== canonicalResult(storedResult.result)) {
    return { error: "Saved Review checkpoint does not match its completed task result." };
  }
  const findingReferences = checkpointResult.result.findingReferences;
  const nextFindingNumber = checkpointResult.result.nextFindingNumber;
  if (findingReferences === undefined || nextFindingNumber === undefined) {
    return { error: "Saved Review checkpoint result is invalid." };
  }
  return {
    record: {
      version: REVIEW_CHECKPOINT_VERSION,
      checkpointId: raw.checkpointId as string,
      conversationId: expectedConversationId,
      taskId: raw.taskId as string,
      parentCheckpointId: raw.parentCheckpointId as string | null,
      entries: raw.entries as SessionEntry[],
      leafId: raw.leafId as string | null,
      runStatus: "completed",
      assignment: assignment.assignment,
      criteriaIdentity: criteriaIdentity.identity,
      result: {
        verdict: checkpointResult.result.verdict,
        summary: checkpointResult.result.summary,
        findings: checkpointResult.result.findings,
        criteriaCoverage: checkpointResult.result.criteriaCoverage,
        findingReferences,
        nextFindingNumber,
        obligations: checkpointResult.result.obligations,
        ...(checkpointResult.result.reconciliation
          ? { reconciliation: checkpointResult.result.reconciliation }
          : {}),
      },
    },
  };
}

function validCheckpointHeader(
  raw: Record<string, unknown>,
  result: Record<string, unknown>,
  expectedConversationId: string,
): boolean {
  return (
    typeof raw.checkpointId === "string" &&
    raw.checkpointId.length > 0 &&
    raw.checkpointId.length <= 128 &&
    raw.conversationId === expectedConversationId &&
    expectedConversationId.startsWith(REVIEW_CONVERSATION_PREFIX) &&
    expectedConversationId.length <= 128 &&
    typeof raw.taskId === "string" &&
    raw.taskId.length > 0 &&
    raw.taskId.length <= 64 &&
    result.taskId === raw.taskId &&
    result.conversationId === expectedConversationId &&
    validParentCheckpointId(raw.parentCheckpointId) &&
    Array.isArray(raw.entries) &&
    raw.entries.length > 0 &&
    (raw.leafId === null || typeof raw.leafId === "string")
  );
}

function validParentCheckpointId(value: unknown): boolean {
  return value === null || (typeof value === "string" && value.length > 0 && value.length <= 128);
}

function validateAssignment(
  value: unknown,
  expectedTaskId: string,
): { assignment: ReviewTaskAssignment } | { error: string } {
  if (!isRecord(value) || !validAssignmentHeader(value)) {
    return { error: "Saved Review assignment is invalid." };
  }
  const raw = value;
  let normalizedReview: ReturnType<typeof normalizeReviewInput>;
  let scope: ReviewScope;
  let requestedTarget: ReviewTargetSpec;
  let resolvedTarget: ResolvedReviewTarget;
  try {
    normalizedReview = normalizeReviewInput({
      ...(raw.sharedContext === undefined ? {} : { sharedContext: raw.sharedContext as string }),
      tasks: [raw.task as ReviewTask],
    } as Parameters<typeof normalizeReviewInput>[0]);
    scope = normalizeReviewScope(raw.scope as ReviewScope);
    requestedTarget = normalizeReviewTarget(raw.requestedTarget as ReviewTargetSpec);
    resolvedTarget = normalizeResolvedTarget(raw.resolvedTarget);
  } catch {
    return { error: "Saved Review assignment is invalid." };
  }
  const task = normalizedReview.tasks[0];
  if (!task || task.id !== expectedTaskId) {
    return { error: "Saved Review assignment does not match its task." };
  }
  return {
    assignment: {
      task,
      ...(normalizedReview.sharedContext ? { sharedContext: normalizedReview.sharedContext } : {}),
      scope,
      repositoryRoot: raw.repositoryRoot as string,
      requestedTarget,
      resolvedTarget,
      criteriaDigest: raw.criteriaDigest as string,
    },
  };
}

function validAssignmentHeader(raw: Record<string, unknown>): boolean {
  return (
    typeof raw.repositoryRoot === "string" &&
    raw.repositoryRoot.length > 0 &&
    raw.repositoryRoot.length <= 4096 &&
    typeof raw.criteriaDigest === "string" &&
    /^[0-9a-f]{64}$/u.test(raw.criteriaDigest)
  );
}

function normalizeResolvedTarget(value: unknown): ResolvedReviewTarget {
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
