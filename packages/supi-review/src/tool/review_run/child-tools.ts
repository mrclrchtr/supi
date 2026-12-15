import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { ReviewSubmission } from "../../types.ts";
import { normalizeDeclineReason } from "./recovery.ts";
import { reviewSubmissionSchema } from "./schemas.ts";
import { normalizeReviewSubmission } from "./submission.ts";

const declineReviewRecoverySchema = Type.Object(
  {
    reason: Type.String({
      minLength: 1,
      maxLength: 2_000,
      description: "Reason that retained history cannot support a valid structured submission.",
    }),
  },
  { additionalProperties: false },
);

/**
 * Hints shared by the child-only tools: each records one in-memory result and ends its child
 * session without touching files or the network. A repeated call overwrites or conflicts with
 * the first, so none is idempotent.
 */
const CHILD_TOOL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

/** Canonical metadata for the child-session tools owned by the review_run workflow. */
export const REVIEW_CHILD_TOOL_SPECS = {
  submitReview: {
    name: "submit_review",
    label: "Submit Review",
    description:
      "Submit the one final structured result for this review task. A successful call ends the Reviewer Session.",
    exposure: "model-only",
    annotations: CHILD_TOOL_ANNOTATIONS,
    parameters: reviewSubmissionSchema,
  },
  declineReviewRecovery: {
    name: "decline_review_recovery",
    label: "Decline Review Recovery",
    description:
      "End Submission Recovery without a Task Verdict when retained history cannot support a valid review submission.",
    exposure: "model-only",
    annotations: CHILD_TOOL_ANNOTATIONS,
    parameters: declineReviewRecoverySchema,
  },
} as const;

/** Shared terminal state for the mutually exclusive recovery tools. */
export interface ReviewRecoveryTerminalState {
  choice?: "submitted" | "declined" | "conflict";
  reason?: string;
  /** Reject an inspection retry that skipped the target. */
  canSubmit?: (callId: string) => Promise<boolean>;
}

/** Build the fixed structured delivery tool retained for one Reviewer Session. */
export function createReviewSubmissionTool(
  submission: { value?: ReviewSubmission },
  recovery?: ReviewRecoveryTerminalState,
) {
  const spec = REVIEW_CHILD_TOOL_SPECS.submitReview;
  return defineTool<typeof spec.parameters, ReviewSubmission | { reason: string }>({
    ...spec,
    execute: async (id, args) => {
      if (!Value.Check(spec.parameters, args)) throw new Error("Invalid review submission.");
      const { verdict: _, ...normalized } = normalizeReviewSubmission(
        args as Parameters<typeof normalizeReviewSubmission>[0],
      );
      if (recovery?.choice === "declined" || recovery?.choice === "conflict") {
        recovery.choice = "conflict";
        throw new Error("Submission Recovery already has a terminal choice.");
      }
      if (recovery?.canSubmit && !(await recovery.canSubmit(id))) {
        recovery.choice = "conflict";
        return {
          content: [
            { type: "text" as const, text: "No Target Evidence inspected. Review failed." },
          ],
          details: { reason: "missing-target-evidence" },
          isError: true,
          terminate: true,
        };
      }
      if (recovery) recovery.choice = "submitted";
      submission.value = normalized;
      return {
        content: [{ type: "text" as const, text: "Review submitted." }],
        details: normalized,
        terminate: true,
      };
    },
  });
}

/** Build the recovery-only terminal tool that declines structured delivery. */
export function createReviewRecoveryDeclineTool(holder: ReviewRecoveryTerminalState) {
  const spec = REVIEW_CHILD_TOOL_SPECS.declineReviewRecovery;
  return defineTool({
    ...spec,
    execute: async (_id, args) => {
      if (!Value.Check(spec.parameters, args)) throw new Error("Invalid recovery decline.");
      const reason = normalizeDeclineReason(args.reason);
      if (!reason) throw new Error("Recovery decline reason must contain visible text.");
      if (holder.choice === "submitted" || holder.choice === "conflict") {
        holder.choice = "conflict";
        throw new Error("Submission Recovery already has a terminal choice.");
      }
      holder.choice = "declined";
      holder.reason = reason;
      return {
        content: [{ type: "text" as const, text: "Review recovery declined." }],
        details: {},
        terminate: true,
      };
    },
  });
}
