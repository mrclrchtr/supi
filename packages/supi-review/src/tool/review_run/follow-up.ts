import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { AgentRunContext } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewCriteriaIdentity } from "../../criteria-types.ts";
import { cloneFinding, type ReviewPredecessorFinding } from "../../reconciliation-types.ts";
import { normalizeReviewInput } from "../../review-input.ts";
import { normalizeReviewScope } from "../../review-scope.ts";
import type { ReviewScope, ReviewTaskResult } from "../../types.ts";
import { AGENT_RESULT_TOOL_NAME, REVIEW_RUN_TOOL_NAME } from "../names.ts";
import { REVIEW_CONVERSATION_PREFIX, stableJson } from "./checkpoint.ts";
import { readSavedReviewConversations } from "./checkpoint-record.ts";
import type { ReviewCheckpoint, ReviewTaskAssignment } from "./checkpoint-types.ts";

/** A valid Review Follow-up target resolved from the active parent branch. */
export interface ResolvedReviewFollowUp {
  readonly kind: "resolved";
  readonly conversationId: string;
  readonly parentCheckpointId: string;
  readonly baseContext: AgentRunContext;
  readonly assignment: ReviewTaskAssignment;
  readonly criteriaIdentity: ReviewCriteriaIdentity;
  readonly reconciliationTargets: readonly ReviewPredecessorFinding[];
  readonly nextFindingNumber: number;
}

export interface InvalidReviewFollowUp {
  readonly kind: "invalid";
  readonly reason: string;
}

export type ReviewFollowUpResolution = ResolvedReviewFollowUp | InvalidReviewFollowUp;

export interface ResolveReviewFollowUpInput {
  readonly branch: readonly SessionEntry[];
  readonly conversationId: string;
  readonly sharedContext?: { readonly provided: boolean; readonly value?: unknown };
  readonly scope?: { readonly provided: boolean; readonly value?: ReviewScope };
}

type ReviewAdvanceStatus = "running" | "awaiting-collection" | "awaiting-delivery";
type ReviewAdvanceMode = "foreground" | "background";

interface PendingReviewAdvance {
  readonly conversationId: string;
  readonly callId: string;
  readonly mode: ReviewAdvanceMode;
  /** Launching assistant entry; binds the claim to the branch that started it. */
  readonly launchId?: string;
  status: ReviewAdvanceStatus;
  /** Background checkpoint that must reach the active branch before the lock releases. */
  checkpointId?: string;
}

/** Handle of one reserved Review conversation advance; its methods are idempotent. */
export interface ReviewAdvanceClaim {
  /** Mark the foreground tool result returned; a successor stays reserved until stored. */
  delivered(advanced: boolean): void;
  /** Background task settlement: success waits for collection, other outcomes release. */
  taskSettled(status: ReviewTaskResult["status"]): void;
  /** Background collection prepared this conversation's checkpoint payload. */
  checkpointDelivered(checkpointId: string): void;
  /** Release a claim whose work ended without a stored checkpoint. */
  release(): void;
}

/** Per-Pi follow-up claims prevent two advances or a fork in the delivery gap. */
export class ReviewFollowUpClaims {
  readonly #claims = new Set<PendingReviewAdvance>();
  /** Prepared background checkpoint payloads by checkpoint ID and collecting tool call. */
  readonly #checkpointPayloadClaims = new Map<string, string>();

  #conflictMessage(conversationId: string, existing: PendingReviewAdvance): string {
    if (existing.status === "running") {
      return `Review conversation "${conversationId}" already has an active Review Follow-up.`;
    }
    if (existing.status === "awaiting-collection") {
      return `Review conversation "${conversationId}" has completed background work. Collect it with ${AGENT_RESULT_TOOL_NAME} before continuing.`;
    }
    return existing.mode === "foreground"
      ? `Review conversation "${conversationId}" has a Review Follow-up result that is not stored yet. Wait for it to be stored before continuing.`
      : `Review conversation "${conversationId}" has a Review Follow-up result that is not stored yet. Collect it with ${AGENT_RESULT_TOOL_NAME} before continuing.`;
  }

  /** Explain a pending claim on this branch that still blocks the conversation, if any. */
  pendingReason(conversationId: string, branch: readonly SessionEntry[]): string | undefined {
    this.reconcile(branch);
    for (const claim of this.#claims) {
      if (claim.conversationId === conversationId && isClaimOnBranch(claim, branch)) {
        return this.#conflictMessage(conversationId, claim);
      }
    }
    return undefined;
  }

  begin(input: {
    readonly conversationId: string;
    readonly callId: string;
    readonly branch: readonly SessionEntry[];
    /** Background advances keep their lock until a collected checkpoint is stored. */
    readonly mode?: ReviewAdvanceMode;
  }): ReviewAdvanceClaim {
    this.reconcile(input.branch);
    const existing = [...this.#claims].find(
      (claim) =>
        claim.conversationId === input.conversationId && isClaimOnBranch(claim, input.branch),
    );
    if (existing) throw new Error(this.#conflictMessage(input.conversationId, existing));
    const launchId = findLaunchEntryId(input.branch, input.callId);
    const claim: PendingReviewAdvance = {
      conversationId: input.conversationId,
      callId: input.callId,
      mode: input.mode ?? "foreground",
      ...(launchId ? { launchId } : {}),
      status: "running",
    };
    this.#claims.add(claim);
    return {
      delivered: (advanced) => {
        if (!this.#claims.has(claim) || claim.mode !== "foreground") return;
        if (advanced) claim.status = "awaiting-delivery";
        else this.#claims.delete(claim);
      },
      taskSettled: (status) => {
        if (!this.#claims.has(claim) || claim.mode !== "background") return;
        if (status === "completed") {
          if (claim.status === "running") claim.status = "awaiting-collection";
          return;
        }
        this.#claims.delete(claim);
      },
      checkpointDelivered: (checkpointId) => {
        if (!this.#claims.has(claim) || claim.mode !== "background") return;
        claim.status = "awaiting-delivery";
        claim.checkpointId = checkpointId;
      },
      release: () => this.#claims.delete(claim),
    };
  }

  /** Claim every conversation of one run atomically, or release all newly acquired claims. */
  beginMany(input: {
    readonly conversationIds: readonly string[];
    readonly callId: string;
    readonly branch: readonly SessionEntry[];
    readonly mode?: ReviewAdvanceMode;
  }): ReadonlyMap<string, ReviewAdvanceClaim> {
    const claims = new Map<string, ReviewAdvanceClaim>();
    try {
      for (const conversationId of input.conversationIds) {
        claims.set(
          conversationId,
          this.begin({
            conversationId,
            callId: input.callId,
            branch: input.branch,
            ...(input.mode ? { mode: input.mode } : {}),
          }),
        );
      }
    } catch (error) {
      for (const claim of claims.values()) claim.release();
      throw error;
    }
    return claims;
  }

  /**
   * Prepare one background collection payload: omit checkpoints already stored or claimed by a
   * concurrent collection, and reserve the rest for this tool call.
   */
  prepareCheckpointDeliveries(input: {
    readonly callId: string;
    readonly checkpointIds: readonly string[];
    readonly branch: readonly SessionEntry[];
  }): ReadonlySet<string> {
    this.reconcile(input.branch);
    const stored = readSavedReviewConversations(input.branch).checkpointIds;
    const included = new Set<string>();
    for (const checkpointId of input.checkpointIds) {
      if (stored.has(checkpointId) || this.#checkpointPayloadClaims.has(checkpointId)) continue;
      this.#checkpointPayloadClaims.set(checkpointId, input.callId);
      included.add(checkpointId);
    }
    return included;
  }

  /** Release settled claims whose result was stored, or every settled claim after a turn. */
  reconcile(branch: readonly SessionEntry[], releaseUnstored = false): void {
    let stored: ReadonlySet<string> | undefined;
    const storedCheckpointIds = () =>
      (stored ??= readSavedReviewConversations(branch).checkpointIds);
    this.#reconcileCheckpointPayloads(branch, releaseUnstored, storedCheckpointIds);
    this.#reconcileAdvanceClaims(branch, releaseUnstored, storedCheckpointIds);
  }

  #reconcileCheckpointPayloads(
    branch: readonly SessionEntry[],
    releaseUnstored: boolean,
    storedCheckpointIds: () => ReadonlySet<string>,
  ): void {
    for (const [checkpointId, callId] of this.#checkpointPayloadClaims) {
      if (
        storedCheckpointIds().has(checkpointId) ||
        releaseUnstored ||
        hasToolResult(branch, callId)
      ) {
        this.#checkpointPayloadClaims.delete(checkpointId);
      }
    }
  }

  #reconcileAdvanceClaims(
    branch: readonly SessionEntry[],
    releaseUnstored: boolean,
    storedCheckpointIds: () => ReadonlySet<string>,
  ): void {
    for (const claim of this.#claims) {
      if (claim.status !== "awaiting-delivery") continue;
      if (claim.mode === "background") {
        if (!claim.checkpointId || storedCheckpointIds().has(claim.checkpointId)) {
          this.#claims.delete(claim);
        }
        continue;
      }
      if (releaseUnstored || hasToolResult(branch, claim.callId)) {
        this.#claims.delete(claim);
      }
    }
  }

  clear(): void {
    this.#claims.clear();
    this.#checkpointPayloadClaims.clear();
  }
}

function hasToolResult(branch: readonly SessionEntry[], callId: string): boolean {
  return branch.some(
    (entry) =>
      entry.type === "message" &&
      entry.message.role === "toolResult" &&
      entry.message.toolCallId === callId,
  );
}

/** Launching assistant entry on the branch, matching the runtime's launch-branch rule. */
function findLaunchEntryId(branch: readonly SessionEntry[], callId: string): string | undefined {
  return branch.find(
    (entry) =>
      entry.type === "message" &&
      entry.message.role === "assistant" &&
      entry.message.content.some((part) => part.type === "toolCall" && part.id === callId),
  )?.id;
}

function isClaimOnBranch(claim: PendingReviewAdvance, branch: readonly SessionEntry[]): boolean {
  return !claim.launchId || branch.some((entry) => entry.id === claim.launchId);
}

/** Resolve one Review Follow-up against the active raw parent branch. */
export function resolveReviewFollowUp(input: ResolveReviewFollowUpInput): ReviewFollowUpResolution {
  if (!input.conversationId.startsWith(REVIEW_CONVERSATION_PREFIX)) {
    return {
      kind: "invalid",
      reason: `Unknown review conversation reference "${input.conversationId}". Review Follow-ups use references returned by ${REVIEW_RUN_TOOL_NAME}.`,
    };
  }
  const saved = readSavedReviewConversations(input.branch).conversations.find(
    (entry) => entry.conversationId === input.conversationId,
  );
  if (!saved) {
    return {
      kind: "invalid",
      reason: `Unknown or off-branch review conversation reference "${input.conversationId}".`,
    };
  }
  if (saved.unavailableReason) {
    return {
      kind: "invalid",
      reason: `Review conversation "${input.conversationId}" cannot continue: ${saved.unavailableReason}`,
    };
  }
  if (!saved.latest || !saved.context) {
    return {
      kind: "invalid",
      reason: `Review conversation "${input.conversationId}" cannot continue: saved context is incomplete.`,
    };
  }
  const assignment = saved.latest.assignment;
  const sharedContext = mergeSharedContext(assignment, input.sharedContext);
  if ("error" in sharedContext) return { kind: "invalid", reason: sharedContext.error };

  if (input.scope?.provided) {
    let providedScope: ReviewScope;
    try {
      providedScope = normalizeReviewScope(input.scope.value);
    } catch (error) {
      return {
        kind: "invalid",
        reason: `Invalid Review Follow-up Review Scope: ${errorMessage(error)}`,
      };
    }
    if (stableJson(providedScope) !== stableJson(saved.latest.assignment.scope)) {
      return {
        kind: "invalid",
        reason: "Review Follow-up must preserve the original Review Scope.",
      };
    }
  }

  const { targets, nextFindingNumber } = reconciliationTargets(saved.latest);
  return {
    kind: "resolved",
    conversationId: input.conversationId,
    parentCheckpointId: saved.latest.checkpointId,
    baseContext: saved.context,
    assignment,
    criteriaIdentity: saved.latest.criteriaIdentity,
    reconciliationTargets: targets,
    nextFindingNumber,
  };
}

/** Direct predecessor findings plus carried unverified obligations, with their stable references. */
function reconciliationTargets(checkpoint: ReviewCheckpoint): {
  targets: ReviewPredecessorFinding[];
  nextFindingNumber: number;
} {
  const { result } = checkpoint;
  const references = result.findingReferences;
  if (references.length !== result.findings.length) {
    throw new Error("Saved Review checkpoint finding references do not match its findings.");
  }
  const targets: ReviewPredecessorFinding[] = [
    ...result.findings.map((finding, index) => ({
      reference: references[index],
      finding: cloneFinding(finding),
      carried: false,
    })),
    ...result.obligations.map((obligation) => ({
      reference: obligation.reference,
      finding: cloneFinding(obligation.finding),
      carried: true,
      previousExplanation: obligation.explanation,
    })),
  ];
  if (!Number.isSafeInteger(result.nextFindingNumber) || result.nextFindingNumber < 1) {
    throw new Error("Saved Review checkpoint finding numbering is invalid.");
  }
  return { targets, nextFindingNumber: result.nextFindingNumber };
}

function mergeSharedContext(
  assignment: ReviewTaskAssignment,
  provided: ResolveReviewFollowUpInput["sharedContext"],
): { sharedContext?: string } | { error: string } {
  if (!provided?.provided) return { sharedContext: assignment.sharedContext };
  if (typeof provided.value !== "string") {
    return { error: "Review Follow-up sharedContext must be a string." };
  }
  let normalizedContext: string | undefined;
  try {
    normalizedContext = normalizeReviewInput({
      sharedContext: provided.value,
      tasks: [assignment.task],
    }).sharedContext;
  } catch (error) {
    return { error: `Invalid Review Follow-up sharedContext: ${errorMessage(error)}` };
  }
  if (normalizedContext !== assignment.sharedContext) {
    return { error: "Review Follow-up must preserve the original shared context." };
  }
  return { sharedContext: assignment.sharedContext };
}

/** Verify every preceded checkpoint is still the latest one on the active branch. */
export function assertFollowUpParentsOnBranch(
  branch: readonly SessionEntry[],
  parents: readonly { readonly conversationId: string; readonly parentCheckpointId: string }[],
): void {
  for (const parent of parents) {
    assertFollowUpParentOnBranch(branch, parent.conversationId, parent.parentCheckpointId);
  }
}

/** Verify the preceding checkpoint is still the latest one on the active branch before returning. */
export function assertFollowUpParentOnBranch(
  branch: readonly SessionEntry[],
  conversationId: string,
  parentCheckpointId: string,
): void {
  const saved = readSavedReviewConversations(branch).conversations.find(
    (entry) => entry.conversationId === conversationId,
  );
  if (saved?.unavailableReason || saved?.latest?.checkpointId !== parentCheckpointId) {
    throw new Error(
      `Review Follow-up for "${conversationId}" lost its preceding checkpoint on the active branch.`,
    );
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
