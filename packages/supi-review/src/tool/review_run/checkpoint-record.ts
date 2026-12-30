import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import {
  type AgentRunContext,
  type RunConversationFormat,
  readRunCheckpoints,
} from "@mrclrchtr/supi-agent-runtime/api";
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
import { REVIEW_CONVERSATION_PREFIX, stableJson } from "./checkpoint.ts";
import { requiresFullReview } from "./checkpoint-carry.ts";
import { validateStoredPredecessorReconciliation } from "./checkpoint-reconciliation.ts";
import { validateResults } from "./checkpoint-result.ts";
import { normalizeResolvedTarget, validateRound } from "./checkpoint-round.ts";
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

/** A raw task result together with its enclosing Review snapshot. */
export interface StoredReviewRecord {
  readonly result: Record<string, unknown>;
  readonly snapshot: unknown;
}

function readReviewEntry(entry: SessionEntry) {
  if (entry.type !== "message" || entry.message.role !== "toolResult") return;
  if (entry.message.isError || !CHECKPOINT_TOOL_NAMES.has(entry.message.toolName)) return;
  const details = entry.message.details;
  if (!isRecord(details) || !Array.isArray(details.results)) return;
  return {
    results: details.results.filter(isRecord),
    snapshot: details.snapshot,
    executionId: details.executionId,
  };
}

function deliveredResumeId(result: Record<string, unknown>) {
  if (
    (result.status === "failed" || result.status === "timeout" || result.status === "canceled") &&
    typeof result.resumeId === "string" &&
    isRecord(result.interruption)
  )
    return result.resumeId;
}

function readReviewRecords(
  entry: SessionEntry,
  interruptions?: Map<string, Record<string, unknown>>,
) {
  const records: StoredReviewRecord[] = [];
  const delivered: string[] = [];
  const consumed: string[] = [];
  const details = readReviewEntry(entry);
  if (!details) return { records };
  for (const result of details.results) {
    if ("checkpoint" in result) records.push({ result, snapshot: details.snapshot });
    const resumedFrom = typeof result.resumedFrom === "string" ? result.resumedFrom : undefined;
    if (resumedFrom !== undefined) consumed.push(resumedFrom);
    const resumeId = deliveredResumeId(result);
    if (resumeId === undefined) continue;
    delivered.push(resumeId);
    if (interruptions) {
      // Follow the active delivery chain across repeated interruptions, including older sessions.
      const originalExecutionId =
        resumedFrom === undefined
          ? details.executionId
          : interruptions.get(resumedFrom)?.originalExecutionId;
      interruptions.set(resumeId, { ...result, originalExecutionId });
    }
  }
  return { records, payloads: { delivered, consumed } };
}

/** Review records include the enclosing result and snapshot needed to validate a checkpoint. */
export const reviewConversationFormat: RunConversationFormat<ReviewCheckpoint, StoredReviewRecord> =
  {
    read: readReviewRecords,
    identify({ result }) {
      const raw = isRecord(result.checkpoint) ? result.checkpoint : undefined;
      const conversationId =
        typeof raw?.conversationId === "string" ? raw.conversationId : result.conversationId;
      return {
        conversationId: typeof conversationId === "string" ? conversationId : undefined,
        checkpointId: typeof raw?.checkpointId === "string" ? raw.checkpointId : undefined,
        parentCheckpointId:
          raw && validParentCheckpointId(raw.parentCheckpointId)
            ? raw.parentCheckpointId
            : undefined,
      };
    },
    parse({ result, snapshot }, predecessor) {
      if (typeof result.conversationId !== "string")
        return { error: "Saved Review context record is invalid." };
      return validateCheckpointShape(result, result.conversationId, snapshot, predecessor);
    },
    transitionError(checkpoint, parent) {
      if (parent && stableJson(parent.assignment) !== stableJson(checkpoint.assignment))
        return "Saved Review context changes its original assignment.";
      return (
        validateStoredPredecessorReconciliation(parent, checkpoint) ??
        validateFindingNumbering(parent, checkpoint)
      );
    },
    describe(damage) {
      return {
        "conflicting-record": "Saved Review context contains a conflicting checkpoint record.",
        "incomplete-ancestry": "Saved Review context has an incomplete checkpoint ancestry.",
        "missing-parent":
          "Saved Review context refers to a missing, stale, or off-branch checkpoint.",
        "invalid-entries": "Saved Review context entries are invalid or incomplete.",
      }[damage];
    },
  };

/** Read and validate Review checkpoint ancestry from one raw active parent branch. */
export function readSavedReviewConversations(branch: readonly SessionEntry[]): {
  conversations: readonly SavedReviewConversation[];
  checkpointIds: ReadonlySet<string>;
  interruptions: ReadonlyMap<string, Record<string, unknown>>;
  consumed: ReadonlySet<string>;
} {
  const interruptions = new Map<string, Record<string, unknown>>();
  const consumed = new Set<string>();
  const { conversations, checkpointIds } = readRunCheckpoints(branch, {
    ...reviewConversationFormat,
    read(entry) {
      const decoded = readReviewRecords(entry, interruptions);
      for (const id of decoded.payloads?.consumed ?? []) consumed.add(id);
      return decoded;
    },
  });
  return {
    conversations: Array.from(conversations, ([conversationId, saved]) =>
      saved.state === "available"
        ? { conversationId, latest: saved.latest, context: saved.context }
        : { conversationId, unavailableReason: saved.reason },
    ),
    checkpointIds,
    interruptions,
    consumed,
  };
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

function validateCheckpointShape(
  result: Record<string, unknown>,
  expectedConversationId: string,
  snapshot: unknown,
  predecessor: ReviewCheckpoint | undefined,
): { record: ReviewCheckpoint } | { error: string } {
  if (!isRecord(result.checkpoint)) {
    return { error: "Saved Review context record is invalid." };
  }
  const raw = result.checkpoint;
  if (
    !validCheckpointHeader(raw, result, expectedConversationId) ||
    raw.runStatus !== "completed" ||
    result.status !== "completed"
  ) {
    return { error: "Saved Review context record is invalid." };
  }
  const assignment = validateAssignment(raw.assignment, raw.taskId as string);
  if ("error" in assignment) return assignment;
  const metadata = validateRound(raw, assignment.assignment, snapshot, predecessor);
  if ("error" in metadata) return metadata;
  const criteriaIdentity = validateStoredCriteriaIdentity(raw.criteriaIdentity);
  if ("error" in criteriaIdentity) return criteriaIdentity;
  if ((criteriaIdentity.identity.profile?.id ?? undefined) !== assignment.assignment.task.profile) {
    return { error: "Saved Review checkpoint criteria identity does not match its assignment." };
  }
  const validated = validateResults(raw, result, predecessor, metadata.round);
  if ("error" in validated) return validated;
  if (
    (raw.entries as unknown[]).length === 0 &&
    !(requiresFullReview(validated.result) && raw.leafId === predecessor?.leafId)
  )
    return { error: "Saved Review context has no usable reviewer entries." };
  return {
    record: {
      ...metadata,
      checkpointId: raw.checkpointId as string,
      conversationId: expectedConversationId,
      taskId: raw.taskId as string,
      parentCheckpointId: raw.parentCheckpointId as string | null,
      entries: raw.entries as SessionEntry[],
      leafId: raw.leafId as string | null,
      runStatus: "completed",
      assignment: assignment.assignment,
      criteriaIdentity: criteriaIdentity.identity,
      result: validated.result,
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
    (raw.leafId === null || typeof raw.leafId === "string")
  );
}

function validParentCheckpointId(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length > 0 && value.length <= 128);
}

/** Validate the immutable assignment shared by checkpoints and interrupted reviews. */
export function validateAssignment(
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
