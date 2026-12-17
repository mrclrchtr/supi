import { defineTool } from "@earendil-works/pi-coding-agent";
import type { AgentRunSessionView } from "@mrclrchtr/supi-agent-runtime/api";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { type AcceptedLimitation, assessVerification } from "../../assessment.ts";
import {
  cloneFinding,
  REVIEW_FINDING_DISPOSITIONS,
  type ReviewPredecessorFinding,
} from "../../reconciliation-types.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";
import type { CriteriaCoverage, ReviewerInvocation } from "../../types.ts";
import {
  createReviewRecoveryDeclineTool,
  deliverReviewSubmission,
  REVIEW_CHILD_TOOL_SPECS,
  type ReviewRecoveryTerminalState,
} from "./child-tools.ts";
import { hasEvidenceBeforeSubmission } from "./inspection.ts";
import { normalizeFollowUpReconciliation, sameFinding } from "./reconciliation.ts";
import { reviewFindingReconciliationSchema, reviewSubmissionSchema } from "./schemas.ts";
import { normalizeSubmissionFields, type ReviewSubmissionInput } from "./submission-fields.ts";

const detail = Type.String({
  pattern: "\\S",
  maxLength: REVIEW_LIMITS.reconciliationExplanationCharacters,
});
const parameters = Type.Object(
  {
    ...reviewSubmissionSchema.properties,
    coverage: Type.Object(
      {
        status: Type.Enum(["complete", "incomplete", "unbounded"] as const, { type: "string" }),
        reason: Type.Optional(Type.String({ ...detail })),
        checked: detail,
        excluded: detail,
      },
      { additionalProperties: false },
    ),
    reopened: Type.Optional(
      Type.Array(
        Type.Object(
          {
            reference: reviewFindingReconciliationSchema.properties.reference,
            currentFinding: Type.Integer({ minimum: 1 }),
            newEvidence: detail,
          },
          { additionalProperties: false },
        ),
      ),
    ),
    reconciliation: Type.Array(
      Type.Object(
        {
          ...reviewFindingReconciliationSchema.properties,
          disposition: Type.Enum([...REVIEW_FINDING_DISPOSITIONS, "accepted"] as const, {
            type: "string",
          }),
          authorization: Type.Optional(
            Type.String({
              ...detail,
              description: "Only for accepted: quote the binding decision, not a caller claim.",
            }),
          ),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

type Input = Static<typeof parameters>;

function focusedCoverage(
  { status, checked, excluded, reason }: Input["coverage"],
  criteria: CriteriaCoverage,
) {
  const scope = { checked: checked.trim(), excluded: excluded.trim() };
  if (status !== "complete") {
    if (!reason?.trim()) throw new Error("Missing focused coverage reason.");
    return { ...scope, status, reason: reason.trim() };
  }
  if (reason !== undefined) throw new Error("Omit the reason for complete focused coverage.");
  if (criteria.status === "incomplete") return { ...scope, ...criteria };
  return { ...scope, status: "complete" as const };
}

interface ReconciliationContext {
  targets: readonly ReviewPredecessorFinding[];
  sources: readonly string[];
  accepted: readonly AcceptedLimitation[];
}

/** Check provenance of the quote. The reviewer must assess its authority and applicability. */
function authorized(entry: Input["reconciliation"][number], context: ReconciliationContext) {
  const target = context.targets.find((item) => item.reference === entry.reference);
  if (!target) throw new Error("Unknown accepted reference.");
  const authorization = entry.authorization?.trim();
  if (
    !authorization ||
    !context.sources.some((text) => `\n${text.trim()}\n`.includes(`\n${authorization}\n`))
  ) {
    throw new Error(
      "Accepted limitations require authorization from the assignment or current criteria.",
    );
  }
  if (entry.currentFinding !== undefined)
    throw new Error("Accepted limitations cannot link a current finding.");
  return {
    reference: entry.reference,
    disposition: "accepted" as const,
    authorization,
    explanation: entry.explanation.trim(),
    finding: cloneFinding(target.finding),
  };
}

function reconcile(
  entries: Input["reconciliation"],
  context: ReconciliationContext,
  findings: ReturnType<typeof normalizeSubmissionFields>["findings"],
) {
  const accepted = new Map<string, ReturnType<typeof authorized>>();
  const ordinary = [];
  for (const entry of entries) {
    if (entry.disposition === "accepted") {
      if (accepted.has(entry.reference)) throw new Error("Duplicate accepted reference.");
      accepted.set(entry.reference, authorized(entry, context));
    } else {
      if (entry.authorization !== undefined)
        throw new Error("Only accepted permits authorization.");
      ordinary.push(entry);
    }
  }
  const normalized = normalizeFollowUpReconciliation({
    raw: ordinary,
    targets: context.targets.filter((t) => !accepted.has(t.reference)),
    findings,
  });
  const byRef = new Map(normalized.reconciliation.map((entry) => [entry.reference, entry]));
  return {
    obligations: normalized.obligations,
    reconciliation: context.targets.map(({ reference }) => {
      const entry = accepted.get(reference) ?? byRef.get(reference);
      if (!entry) throw new Error(`Missing reconciliation for ${reference}.`);
      return entry;
    }),
  };
}

/** Historical decisions stay closed unless the reviewer cites a specific change in evidence. */
function limitations(
  context: ReconciliationContext,
  reopened: NonNullable<Input["reopened"]>,
  findings: ReturnType<typeof normalizeSubmissionFields>["findings"],
) {
  const remaining = new Map(context.accepted.map((entry) => [entry.reference, entry]));
  for (const entry of reopened) {
    if (!remaining.delete(entry.reference) || !findings[entry.currentFinding - 1])
      throw new Error("Reopening requires a unique accepted reference and an existing finding.");
  }
  return [...remaining.values()];
}

function normalize(args: Input, context: ReconciliationContext) {
  const fields = normalizeSubmissionFields(args as ReviewSubmissionInput);
  const { reconciliation, obligations } = reconcile(args.reconciliation, context, fields.findings);
  const reopened = args.reopened ?? [];
  const accepted = [
    ...limitations(context, reopened, fields.findings),
    ...reconciliation.filter((entry) => entry.disposition === "accepted"),
  ];
  for (const entry of accepted) {
    if (fields.findings.some((finding) => sameFinding(entry.finding, finding)))
      throw new Error("Reporting an accepted limitation requires new evidence.");
  }
  const result = assessVerification({
    coverage: focusedCoverage(args.coverage, fields.criteriaCoverage),
    findings: fields.findings,
    reconciliation,
  });
  return { ...result, ...fields, obligations, accepted, reopened };
}

/** Investigation and recovery share a model-only terminal pair and the current packet evidence gate. */
export function verificationSubmissionTools(
  invocation: ReviewerInvocation,
  context: ReconciliationContext,
  messages: () => AgentRunSessionView["messages"],
) {
  const terminal: ReviewRecoveryTerminalState = {
    requiresCurrentEvidence: (id) => hasEvidenceBeforeSubmission(invocation, messages(), id),
  };
  const submission: { value?: ReturnType<typeof normalize> } = {};
  const tool = defineTool<typeof parameters, ReturnType<typeof normalize> | { reason: string }>({
    ...REVIEW_CHILD_TOOL_SPECS.submitReview,
    parameters,
    execute: async (id, args) => {
      if (!Value.Check(parameters, args)) throw new Error("Invalid verification submission.");
      return deliverReviewSubmission(id, submission, normalize(args, context), terminal);
    },
  });
  return { tool, submission, terminal, decline: createReviewRecoveryDeclineTool(terminal) };
}
