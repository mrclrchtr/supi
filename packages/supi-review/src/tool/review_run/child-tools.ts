import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { ReviewReconciliationContext } from "../../reconciliation-types.ts";
import type { ReviewSubmission } from "../../types.ts";
import { normalizeDeclineReason } from "./recovery.ts";
import { reviewFollowUpSubmissionSchema, reviewSubmissionSchema } from "./schemas.ts";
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

/** Safe correction guidance for a normal direct follow-up submission without current evidence. */
const MISSING_TARGET_EVIDENCE_CORRECTION =
  "No current Target Evidence inspected. Before calling submit_review again, use native read on a current target file (in change mode, a changed target file or the saved target diff's patch hunks; headers alone do not suffice) or a native grep on a current target path with a matching line attributed to that file. Files unchanged from an earlier round count when inspected now. Tool metadata, shell output such as sed or git status, and restored history do not count.";

/** Shared terminal state for the mutually exclusive recovery tools. */
export interface ReviewRecoveryTerminalState {
  choice?: "submitted" | "declined" | "conflict";
  reason?: string;
  /** Reject an inspection retry that skipped the target. */
  canSubmit?: (callId: string) => Promise<boolean>;
  /** Persistent evidence requirement for a follow-up Reviewer Session. */
  requiresCurrentEvidence?: (callId: string) => Promise<boolean>;
  /** True once the initial Reviewer turn settled and a continuation turn may start. */
  continuationStarted?: boolean;
  /** One normal-phase correction for missing Target Evidence was already offered. */
  evidenceCorrectionUsed?: boolean;
  /** Missing Target Evidence caused a terminal rejection or continuation failure. */
  missingEvidenceRejected?: boolean;
}

type RecoverySubmissionCheck = "ok" | "conflict" | "missing-target-evidence";

function terminalConflict(recovery: ReviewRecoveryTerminalState | undefined): boolean {
  return recovery?.choice === "declined" || recovery?.choice === "conflict";
}

function correctionAvailable(recovery: ReviewRecoveryTerminalState | undefined): boolean {
  return Boolean(
    recovery?.requiresCurrentEvidence &&
      !recovery.continuationStarted &&
      !recovery.evidenceCorrectionUsed &&
      recovery.choice === undefined,
  );
}

function rejectSubmissionConflict(recovery: ReviewRecoveryTerminalState | undefined): never {
  if (recovery) recovery.choice = "conflict";
  throw new Error("Submission Recovery already has a terminal choice.");
}

function missingTargetEvidenceResult(
  recovery: ReviewRecoveryTerminalState | undefined,
  offerCorrection: boolean,
) {
  if (recovery && offerCorrection) {
    recovery.evidenceCorrectionUsed = true;
    return {
      content: [{ type: "text" as const, text: MISSING_TARGET_EVIDENCE_CORRECTION }],
      details: { reason: "missing-target-evidence" },
      isError: true,
    };
  }
  if (recovery) {
    recovery.choice = "conflict";
    recovery.missingEvidenceRejected = true;
  }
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

/** Build the fixed structured delivery tool retained for one Reviewer Session. */
export function createReviewSubmissionTool(
  submission: { value?: ReviewSubmission },
  recovery?: ReviewRecoveryTerminalState,
  options: { readonly reconciliation?: ReviewReconciliationContext } = {},
) {
  const spec = REVIEW_CHILD_TOOL_SPECS.submitReview;
  const parameters = options.reconciliation ? reviewFollowUpSubmissionSchema : spec.parameters;
  const normalizeOptions = normalizationOptions(options);
  return defineTool<typeof parameters, ReviewSubmission | { reason: string }>({
    ...spec,
    parameters,
    execute: async (id, args) => {
      if (!Value.Check(parameters, args)) throw new Error("Invalid review submission.");
      const { verdict: _, ...normalized } = normalizeReviewSubmission(
        args as Parameters<typeof normalizeReviewSubmission>[0],
        normalizeOptions,
      );
      const check = await checkRecoverySubmission(id, recovery);
      if (check === "conflict" || terminalConflict(recovery)) {
        rejectSubmissionConflict(recovery);
      }
      if (check === "missing-target-evidence") {
        return missingTargetEvidenceResult(recovery, correctionAvailable(recovery));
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
