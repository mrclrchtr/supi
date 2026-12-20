import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { AgentRunContext } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewCriteriaIdentity } from "../../criteria-types.ts";
import { cloneFinding, type ReviewPredecessorFinding } from "../../reconciliation-types.ts";
import { normalizeReviewInput } from "../../review-input.ts";
import { normalizeReviewScope } from "../../review-scope.ts";
import type { ReviewScope } from "../../types.ts";
import { REVIEW_RUN_TOOL_NAME } from "../names.ts";
import { REVIEW_CONVERSATION_PREFIX, stableJson } from "./checkpoint.ts";
import { readSavedReviewConversations } from "./checkpoint-record.ts";
import type { ReviewCheckpoint, ReviewTaskAssignment } from "./checkpoint-types.ts";

export { type ReviewAdvanceClaim, ReviewFollowUpClaims } from "./follow-up-claims.ts";

/** A valid Review Follow-up target resolved from the active parent branch. */
export interface ResolvedReviewFollowUp {
  readonly kind: "resolved";
  readonly predecessor: ReviewCheckpoint;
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
    predecessor: saved.latest,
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
