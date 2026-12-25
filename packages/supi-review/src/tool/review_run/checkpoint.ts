import { randomUUID } from "node:crypto";
import { type AgentRunContext, contextDelta } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewCriteriaIdentity } from "../../criteria-types.ts";
import {
  cloneFinding,
  type ReviewFindingReconciliation,
  type ReviewObligation,
} from "../../reconciliation-types.ts";
import type { TaskCriteria } from "../../target/criteria.ts";
import { sha256 } from "../../target/hash.ts";
import {
  instructionFilesForMode,
  type ReviewInstructionFiles,
} from "../../target/instruction-files.ts";
import type { ReviewMode, ReviewTask, ReviewTaskResult } from "../../types.ts";
import { requiresFullReview, verificationCheckpointResult } from "./checkpoint-carry.ts";
import type {
  ReviewCheckpoint,
  ReviewCheckpointResult,
  ReviewedSnapshot,
  ReviewTaskAssignment,
} from "./checkpoint-types.ts";
import { reconcileLimitations } from "./limitations.ts";

/** Review conversation references are distinct from Delegation conversation references. */
export const REVIEW_CONVERSATION_PREFIX = "review-";
/** Version of the stored Review checkpoint record and its validation. */
export const REVIEW_CHECKPOINT_VERSION = 4;

/** Generate a review-specific conversation reference. */
export function newReviewConversationId(): string {
  return `${REVIEW_CONVERSATION_PREFIX}${randomUUID()}`;
}

/** Bind an opaque resume handle to one exact private record, including its context delta. */
export function interruptionId(data: unknown): string {
  return `resume-${sha256(stableJson(data))}`;
}

/** Deterministic JSON for hashing and comparing stored checkpoint data. */
export function stableJson(value: unknown): string {
  return JSON.stringify(canonicalJson(value));
}

function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalJson(item));
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort((left, right) => left.localeCompare(right))) {
      const item = record[key];
      if (item !== undefined) sorted[key] = canonicalJson(item);
    }
    return sorted;
  }
  return value;
}

/** The instruction-file facts a task's Reviewer Packet actually carries. */
function effectiveInstructionFiles(
  instructionFiles: ReviewInstructionFiles,
  mode: ReviewMode,
): unknown {
  const files = instructionFilesForMode(instructionFiles, mode);
  if (mode === "change") return files;
  return {
    ...(files.root
      ? {
          root: {
            path: files.root.path,
            sha256: files.root.sha256,
            lines: files.root.lines,
            content: files.root.content,
          },
        }
      : {}),
    indexed: files.indexed.map((file) => ({
      path: file.path,
      sha256: file.sha256,
      lines: file.lines,
      coveredScopePaths: file.coveredScopePaths,
    })),
  };
}

/** Digest the resolved criteria inputs of one task. */
export function reviewCriteriaDigest(
  task: ReviewTask,
  criteria: TaskCriteria | undefined,
  instructionFiles: ReviewInstructionFiles,
): string {
  return sha256(
    stableJson({
      task: {
        mode: task.mode,
        profile: task.profile ?? null,
        sources: task.sources ?? null,
      },
      criteria: criteria?.issues
        ? {
            ...criteria,
            issues: criteria.issues.map(
              ({ identity: { fetchedAt: _time, ...identity } }) => identity,
            ),
          }
        : (criteria ?? null),
      instructionFiles: effectiveInstructionFiles(instructionFiles, task.mode),
    }),
  );
}

/** Build one checkpoint delta and retain the completed task result beside it. */
export function createReviewCheckpoint(input: {
  readonly predecessor?: ReviewCheckpoint;
  readonly context: AgentRunContext | undefined;
  readonly baseContext: AgentRunContext | undefined;
  readonly conversationId: string;
  readonly parentCheckpointId: string | null;
  readonly taskId: string;
  readonly assignment: ReviewTaskAssignment;
  readonly criteriaIdentity: ReviewCriteriaIdentity;
  readonly snapshot: ReviewedSnapshot;
  readonly result: ReviewCheckpointResult;
}): ReviewCheckpoint | undefined {
  const delta = contextDelta(input.context, input.baseContext);
  const escalation = requiresFullReview(input.result);
  if (!delta && !(escalation && input.baseContext)) {
    return undefined;
  }
  const checkpointId = randomUUID();
  const lastFullCheckpointId =
    input.result.assessment === "verification"
      ? input.predecessor?.round?.lastFullCheckpointId
      : checkpointId;
  if (!lastFullCheckpointId) throw new Error("Missing last full Review checkpoint.");
  return {
    version: REVIEW_CHECKPOINT_VERSION,
    checkpointId,
    round: { ...input.snapshot, lastFullCheckpointId },
    conversationId: input.conversationId,
    taskId: input.taskId,
    parentCheckpointId: input.parentCheckpointId,
    // An escalation binds the next round even if the reviewer produced no usable delta.
    entries: delta?.entries ?? [],
    leafId: delta ? delta.leafId : (input.baseContext?.leafId ?? null),
    runStatus: "completed",
    assignment: input.assignment,
    criteriaIdentity: input.criteriaIdentity,
    result: input.result,
  };
}

function cloneReconciliation(entry: ReviewFindingReconciliation): ReviewFindingReconciliation {
  return {
    ...entry,
    finding: cloneFinding(entry.finding),
    ...(entry.currentFinding !== undefined ? { currentFinding: entry.currentFinding } : {}),
  };
}

function cloneObligation(obligation: ReviewObligation): ReviewObligation {
  return { ...obligation, finding: cloneFinding(obligation.finding) };
}

/** Take the durable result fields from one completed Review Task result. */
export function reviewCheckpointResult(
  result: ReviewTaskResult,
  findingReferences: readonly string[],
  nextFindingNumber: number,
  predecessor?: ReviewCheckpoint,
): ReviewCheckpointResult | undefined {
  if (result.status !== "completed") return undefined;
  if (result.assessment === "verification") {
    return verificationCheckpointResult(result, findingReferences, nextFindingNumber, predecessor);
  }
  const { accepted, reopened } = reconcileLimitations(
    predecessor?.result.accepted,
    result.reopened,
    result.findings,
  );
  return {
    ...(accepted.length ? { accepted: structuredClone(accepted) } : {}),
    ...(reopened.length ? { reopened: structuredClone(reopened) } : {}),
    verdict: result.verdict,
    summary: result.summary,
    findings: result.findings.map(cloneFinding),
    criteriaCoverage: { ...result.criteriaCoverage },
    findingReferences: [...findingReferences],
    nextFindingNumber,
    obligations: (result.obligations ?? []).map(cloneObligation),
    ...(result.reconciliation
      ? { reconciliation: result.reconciliation.map(cloneReconciliation) }
      : {}),
  };
}
