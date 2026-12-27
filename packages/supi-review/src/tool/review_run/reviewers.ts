import {
  captureAgentRunAuxiliaryModels,
  raceAgentRunStartup,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewerSelections, reviewerIdentity } from "../../reviewer-models.ts";
import type {
  ReviewerAuditRequest,
  ReviewerCapabilities,
  ReviewerRunResult,
  ReviewerTaskInput,
  ReviewModelSelection,
} from "../../types.ts";
import { type ReviewerRecoveryObservation, runReviewer } from "./runner.ts";

/** Runtime resources captured in the containing session, never inherited from the target. */
export interface ReviewerSettings extends ReviewerCapabilities {
  auditStore?: ReviewerAuditRequest["store"];
}

/** Per-task facts available only after the workspace has been frozen. */
export interface ReviewerAssignment extends ReviewerTaskInput {
  workspaceReceipt: ReviewerAuditRequest["workspaceReceipt"];
}

/** Run one assignment against the resources opened for its Review. */
export type RunReviewer = (
  assignment: ReviewerAssignment,
  observation?: ReviewerRecoveryObservation,
) => Promise<ReviewerRunResult>;

/** Pilot measurement reads identities before any asynchronous startup or workspace creation. */
export interface Reviewers extends ReviewerSelections {
  open(signal?: AbortSignal): Promise<RunReviewer>;
}

/** Bind resolved models and capabilities once. Only the returned runner can start sessions. */
export function createReviewers(
  select: (id: string) => {
    model: ReviewModelSelection;
    identity: ReturnType<typeof reviewerIdentity>;
  },
  { auditStore, ...capabilities }: ReviewerSettings,
): Reviewers {
  return {
    forTask: (id) => select(id).identity,
    async open(signal) {
      signal?.throwIfAborted();
      const { providerAuthority, reviewerCodemodeEnabled } = capabilities;
      const authorizedAuxiliaryModels =
        reviewerCodemodeEnabled && providerAuthority
          ? await raceAgentRunStartup(captureAgentRunAuxiliaryModels(providerAuthority), signal)
              .result
          : undefined;
      signal?.throwIfAborted();
      return ({ workspaceReceipt, ...assignment }, observation) => {
        const { model, identity } = select(assignment.task.id);
        return runReviewer(
          {
            ...assignment,
            ...capabilities,
            model,
            requestedThinkingLevel: identity.requestedThinkingLevel,
            effectiveThinkingLevel: identity.effectiveThinkingLevel,
            ...(authorizedAuxiliaryModels ? { authorizedAuxiliaryModels } : {}),
            ...(auditStore ? { audit: { store: auditStore, workspaceReceipt } } : {}),
          },
          observation,
        );
      };
    },
  };
}
