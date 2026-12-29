import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { ReviewReconciliationContext } from "../../reconciliation-types.ts";
import type { ReviewSubmission, SubmissionRecovery } from "../../types.ts";
import { CURRENT_TARGET_EVIDENCE_GUIDANCE } from "./inspection.ts";
import { normalizeDeclineReason } from "./recovery.ts";
import {
  reassessmentSubmissionSchema,
  reviewerToolSchema,
  reviewFollowUpSubmissionSchema,
  reviewSubmissionSchema,
} from "./schemas.ts";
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
      "Submit the one final structured result for this review task. A successful call ends the Reviewer Session. For unused fields, omit optional keys and use null for required nullable keys.",
    constrainedSampling: { type: "json_schema", strict: "prefer" },
    exposure: "model-only",
    annotations: CHILD_TOOL_ANNOTATIONS,
    parameters: reviewerToolSchema,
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

/** Safe correction guidance for a normal direct follow-up submission without current evidence. */
const MISSING_TARGET_EVIDENCE_CORRECTION = `No current Target Evidence inspected. Before calling submit_review again, establish current Target Evidence. ${CURRENT_TARGET_EVIDENCE_GUIDANCE} Files unchanged from an earlier round count when inspected now.`;

/** One Reviewer's submission choice and evidence checks across investigation and recovery. */
export interface ReviewRecoveryTerminalState {
  /** A local interruption permits submission-only recovery, never a new inspection. */
  guardTrigger?: SubmissionRecovery["guardTrigger"];
  /** Entries into submit_review.execute, including rejected submissions, across all turns. */
  executions?: number;
  choice?: "submitted" | "declined" | "conflict";
  reason?: string;
  /** Reject an inspection retry that skipped the target. */
  canSubmit?: (callId: string) => Promise<boolean>;
  /** Persistent evidence requirement for a follow-up Reviewer Session. */
  requiresCurrentEvidence?: (callId: string) => Promise<boolean>;
  /** Only the initial investigation (unset) can offer a single evidence correction. */
  evidencePhase?: "correction" | "continuation" | "rejected";
}

type RecoverySubmissionCheck = "ok" | "conflict" | "missing-target-evidence";

function terminalConflict(recovery: ReviewRecoveryTerminalState | undefined): boolean {
  return recovery?.choice === "declined" || recovery?.choice === "conflict";
}

function rejectSubmissionConflict(recovery: ReviewRecoveryTerminalState | undefined): never {
  if (recovery) recovery.choice = "conflict";
  throw new Error("Submission Recovery already has a terminal choice.");
}

function missingTargetEvidenceResult(recovery: ReviewRecoveryTerminalState) {
  if (recovery.requiresCurrentEvidence && !recovery.evidencePhase) {
    recovery.evidencePhase = "correction";
    return {
      content: [{ type: "text" as const, text: MISSING_TARGET_EVIDENCE_CORRECTION }],
      details: { reason: "missing-target-evidence" },
      isError: true,
    };
  }
  recovery.choice = "conflict";
  recovery.evidencePhase = "rejected";
  return {
    content: [{ type: "text" as const, text: "No Target Evidence inspected. Review failed." }],
    details: { reason: "missing-target-evidence" },
    isError: true,
    terminate: true,
  };
}

async function checkRecoverySubmission(
  id: string,
  recovery: ReviewRecoveryTerminalState | undefined,
): Promise<RecoverySubmissionCheck> {
  if (!recovery) return "ok";
  if (terminalConflict(recovery)) return "conflict";
  const hasCurrentEvidence = !recovery.requiresCurrentEvidence
    ? true
    : await recovery.requiresCurrentEvidence(id);
  const retryAllowsSubmit = !recovery.canSubmit ? true : await recovery.canSubmit(id);
  return hasCurrentEvidence && retryAllowsSubmit ? "ok" : "missing-target-evidence";
}

function normalizationOptions(options: { readonly reconciliation?: ReviewReconciliationContext }) {
  return options.reconciliation ? { reconciliation: options.reconciliation } : {};
}

/** Explain the first round-specific constraint without replaying the submitted review. */
export function invalidSubmission(
  kind: "review" | "verification",
  schema: Type.TSchema,
  args: unknown,
) {
  const [error] = Value.Errors(schema, args);
  const correction =
    error.keyword === "boolean" && error.schemaPath.endsWith("/additionalProperties")
      ? `omit ${error.instancePath} in this round`
      : `${error.instancePath} ${error.message}`.trim();
  return new Error(`Invalid ${kind} submission: ${correction}`);
}

/** Build the fixed structured delivery tool retained for one Reviewer Session. */
export function createReviewSubmissionTool(
  submission: { value?: ReviewSubmission },
  recovery?: ReviewRecoveryTerminalState,
  options: { readonly reconciliation?: ReviewReconciliationContext } = {},
) {
  const spec = REVIEW_CHILD_TOOL_SPECS.submitReview;
  const parameters = options.reconciliation?.accepted?.length
    ? reassessmentSubmissionSchema
    : options.reconciliation
      ? reviewFollowUpSubmissionSchema
      : reviewSubmissionSchema;
  const normalizeOptions = normalizationOptions(options);
  return defineTool<typeof reviewerToolSchema, ReviewSubmission | { reason: string }>({
    ...spec,
    execute: async (id, args) => {
      if (recovery) recovery.executions = (recovery.executions ?? 0) + 1;
      if (!Value.Check(parameters, args)) throw invalidSubmission("review", parameters, args);
      const { verdict: _, ...normalized } = normalizeReviewSubmission(
        args as Parameters<typeof normalizeReviewSubmission>[0],
        normalizeOptions,
      );
      return deliverReviewSubmission(id, submission, normalized, recovery);
    },
  });
}

/** Settle full or focused submissions through the same evidence and terminal-choice gate. */
export async function deliverReviewSubmission<T>(
  id: string,
  submission: { value?: T },
  normalized: T,
  recovery: ReviewRecoveryTerminalState | undefined,
) {
  const check = await checkRecoverySubmission(id, recovery);
  if (check === "conflict" || terminalConflict(recovery)) {
    rejectSubmissionConflict(recovery);
  }
  // A parallel call may have settled while the evidence check was awaiting Git.
  if (recovery?.choice === "submitted") {
    return {
      content: [{ type: "text" as const, text: "Review already submitted." }],
      details: { reason: "already-submitted" },
      isError: true,
      terminate: true,
    };
  }
  if (check === "missing-target-evidence" && recovery) {
    return missingTargetEvidenceResult(recovery);
  }
  if (recovery) recovery.choice = "submitted";
  submission.value = normalized;
  return {
    content: [{ type: "text" as const, text: "Review submitted." }],
    details: normalized,
    terminate: true,
  };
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
