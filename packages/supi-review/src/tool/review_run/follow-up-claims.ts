import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ReviewTaskResult } from "../../types.ts";
import { AGENT_RESULT_TOOL_NAME } from "../names.ts";
import { readSavedReviewConversations, type SavedReviewConversation } from "./checkpoint-record.ts";

/** A completed resume can consume its handle without creating a follow-up checkpoint. */
export function consumptionId(resumeId: string): string {
  return `consumed:${resumeId}`;
}

type ReviewAdvanceStatus = "running" | "awaiting-collection" | "awaiting-delivery";
type ReviewAdvanceMode = "foreground" | "background";

interface PendingReviewAdvance {
  readonly conversationId: string;
  readonly callId: string;
  readonly mode: ReviewAdvanceMode;
  readonly resume?: boolean;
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
  /** Keep a renewed resume reference reserved until the replacement reaches the branch. */
  taskSettled(status: ReviewTaskResult["status"], renewing?: boolean): void;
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
    if (existing.resume) {
      if (existing.status === "running")
        return "A resume is already active for this inspection. Wait for its result.";
      if (existing.status === "awaiting-collection")
        return `The resume finished in the background. Collect its result with ${AGENT_RESULT_TOOL_NAME} before continuing.`;
      return existing.mode === "background"
        ? `The resume result is not stored yet. Collect it again with ${AGENT_RESULT_TOOL_NAME} before continuing.`
        : "The resume result is being delivered. Wait for it to be stored before continuing.";
    }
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
    readonly resume?: boolean;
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
      resume: input.resume,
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
      taskSettled: (status, renewing) => {
        if (!this.#claims.has(claim) || claim.mode !== "background") return;
        if (status === "completed" || renewing) {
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
    readonly resume?: boolean;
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
            resume: input.resume,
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
   * Prepare one background collection payload: omit checkpoints already stored, claimed, or
   * stale for the active branch's latest conversation state, and reserve the rest for this call.
   */
  prepareCheckpointDeliveries(input: {
    readonly callId: string;
    readonly launchCallId: string;
    readonly checkpoints: readonly {
      readonly checkpointId: string;
      readonly conversationId: string;
      readonly parentCheckpointId: string | null;
      readonly resumedFrom?: string;
    }[];
    readonly branch: readonly SessionEntry[];
  }): {
    included: ReadonlySet<string>;
    reusable: ReadonlySet<string>;
    superseded: ReadonlySet<string>;
  } {
    this.reconcile(input.branch);
    const saved = readSavedReviewConversations(input.branch);
    const conversations = new Map(
      saved.conversations.map((conversation) => [conversation.conversationId, conversation]),
    );
    const included = new Set<string>();
    const reusable = new Set<string>();
    const superseded = new Set<string>();
    for (const checkpoint of input.checkpoints) {
      const current = conversations.get(checkpoint.conversationId);
      if (saved.checkpointIds.has(checkpoint.checkpointId)) {
        classifyRepeat(current, checkpoint.checkpointId, { reusable, superseded });
        continue;
      }
      if (
        saved.consumed.has(checkpoint.checkpointId) ||
        this.#checkpointPayloadClaims.has(checkpoint.checkpointId)
      ) {
        continue;
      }
      if (
        !canDeliverCheckpoint({
          checkpoint,
          conversation: current,
          claims: this.#claims,
          branch: input.branch,
          launchCallId: input.launchCallId,
        })
      ) {
        continue;
      }
      if (saved.interruptions.has(checkpoint.checkpointId)) {
        reusable.add(checkpoint.checkpointId);
        continue;
      }
      if (
        checkpoint.resumedFrom &&
        (!saved.interruptions.has(checkpoint.resumedFrom) ||
          saved.consumed.has(checkpoint.resumedFrom))
      )
        continue;
      this.#checkpointPayloadClaims.set(checkpoint.checkpointId, input.callId);
      included.add(checkpoint.checkpointId);
    }
    return { included, reusable, superseded };
  }

  /** Release settled claims whose result was stored, or every settled claim after a turn. */
  reconcile(branch: readonly SessionEntry[], releaseUnstored = false): void {
    let stored: ReadonlySet<string> | undefined;
    const storedCheckpointIds = () => {
      if (!stored) {
        const saved = readSavedReviewConversations(branch);
        stored = new Set([
          ...saved.checkpointIds,
          ...saved.interruptions.keys(),
          ...Array.from(saved.consumed, consumptionId),
        ]);
      }
      return stored;
    };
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

/** Only a valid saved chain can distinguish an old round from a reusable repeat. */
function classifyRepeat(
  current: SavedReviewConversation | undefined,
  checkpointId: string,
  sets: { reusable: Set<string>; superseded: Set<string> },
) {
  if (current?.unavailableReason || !current?.latest) return;
  const ids = current.latest.checkpointId === checkpointId ? sets.reusable : sets.superseded;
  ids.add(checkpointId);
}

/** Whether a background checkpoint is the next saved successor on this branch. */
function canDeliverCheckpoint(input: {
  readonly checkpoint: {
    readonly checkpointId: string;
    readonly conversationId: string;
    readonly parentCheckpointId: string | null;
  };
  readonly conversation: SavedReviewConversation | undefined;
  readonly claims: ReadonlySet<PendingReviewAdvance>;
  readonly branch: readonly SessionEntry[];
  readonly launchCallId: string;
}): boolean {
  const { checkpoint, conversation, claims, branch, launchCallId } = input;
  if (conversation?.unavailableReason) return false;
  if (checkpoint.parentCheckpointId === null) {
    if (conversation?.latest) return false;
  } else if (conversation?.latest?.checkpointId !== checkpoint.parentCheckpointId) {
    return false;
  }
  for (const claim of claims) {
    if (claim.conversationId !== checkpoint.conversationId || !isClaimOnBranch(claim, branch))
      continue;
    const sameDelivery =
      claim.mode === "background" &&
      (claim.status === "awaiting-collection"
        ? claim.callId === launchCallId
        : claim.status === "awaiting-delivery" && claim.checkpointId === checkpoint.checkpointId);
    if (!sameDelivery) return false;
  }
  return true;
}
