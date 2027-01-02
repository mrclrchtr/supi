import { defineTool } from "@earendil-works/pi-coding-agent";
import type { AgentRunSessionView } from "@mrclrchtr/supi-agent-runtime/api";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { type AcceptedLimitation, assessVerification } from "../../assessment.ts";
import { cloneFinding, type ReviewPredecessorFinding } from "../../reconciliation-types.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";
import type { ReviewerTaskInput, ReviewFinding } from "../../types.ts";
import {
  createReviewRecoveryDeclineTool,
  deliverReviewSubmission,
  invalidSubmission,
  REVIEW_CHILD_TOOL_SPECS,
  type ReviewRecoveryTerminalState,
} from "./child-tools.ts";
import { hasEvidenceBeforeSubmission } from "./inspection.ts";
import { assertLimitationsClosed, reconcileLimitations } from "./limitations.ts";
import { normalizeFollowUpReconciliation } from "./reconciliation.ts";
import { verificationSubmissionSchema as parameters } from "./schemas.ts";
import {
  normalizeSubmissionFields,
  type ReviewSubmissionInput,
  requireText,
} from "./submission-fields.ts";

type Input = Static<typeof parameters>;

/** Focused inspection gaps are distinct from unavailable criteria; either can prevent verification. */
function focusedCoverage({ status, checked, excluded, reason }: Input["coverage"]) {
  const scope = { checked: checked.trim(), excluded: excluded.trim() };
  if (status !== "complete") {
    if (!reason?.trim()) throw new Error("Missing focused coverage reason.");
    return { ...scope, status, reason: reason.trim() };
  }
  if (reason !== undefined)
    throw new Error(
      "Complete focused coverage needs no reason. Omit coverage.reason or use null if the key is required.",
    );
  return { ...scope, status: "complete" as const };
}

interface ReconciliationContext {
  replay: boolean;
  targets: readonly ReviewPredecessorFinding[];
  sources: readonly string[];
  accepted: readonly AcceptedLimitation[];
}

/** Check provenance of the quote. The reviewer must assess its authority and applicability. */
function authorized(entry: Input["reconciliation"][number], context: ReconciliationContext) {
  const target = context.targets.find((item) => item.reference === entry.reference);
  if (!target) throw new Error("Unknown accepted reference.");
  const authorization = entry.authorization?.quote.trim();
  const authority = entry.authorization?.by.trim();
  if (
    !authorization ||
    !authority ||
    authority === authorization ||
    !authorization.includes(authority) ||
    !context.sources.some((text) => `\n${text.trim()}\n`.includes(`\n${authorization}\n`))
  ) {
    throw new Error(
      "Quote authorization naming the decision-maker from the embedded constraints or criteria. Otherwise report open or unverified.",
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

/** Require one entry per target and restore predecessor order across both disposition sets. */
function reconcile(
  entries: Input["reconciliation"],
  context: ReconciliationContext,
  findings: ReturnType<typeof normalizeSubmissionFields>["findings"],
) {
  const accepted = new Map<string, ReturnType<typeof authorized>>();
  const ordinary = [];
  for (const entry of entries) {
    if (entry.disposition === "accepted") {
      if (entry.unchanged !== undefined) throw new Error("Only open permits unchanged.");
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

function appendBlockerEvidence(
  args: Input,
  findings: ReviewFinding[],
  reconciliation: ReturnType<typeof reconcile>["reconciliation"],
) {
  const supplied = new Set<number>();
  for (const { currentFinding, basis, explanation } of args.blockerLinks ?? []) {
    const finding = findings[currentFinding - 1];
    if (!finding?.blocksAcceptance || supplied.has(currentFinding))
      throw new Error("Each blocker link must name a distinct current blocker.");
    if (basis !== "fix" && !reconciliation.some((row) => row.reference === basis))
      throw new Error(`Unknown blocker basis ${basis}.`);
    supplied.add(currentFinding);
    finding.description = requireText(
      `${finding.description}\nBlocker basis (${basis}): ${explanation.trim()}`,
      "Finding description including blocker basis",
      REVIEW_LIMITS.findingDescriptionCharacters,
    );
  }
  return supplied;
}

/** Keep attribution in the finding evidence so every report and checkpoint retains it. */
function attributeBlockers(
  args: Input,
  findings: ReviewFinding[],
  reconciliation: ReturnType<typeof reconcile>["reconciliation"],
) {
  const linked = new Set(args.reopened?.map((row) => row.currentFinding));
  for (const row of reconciliation) {
    if (row.disposition !== "open" || !row.currentFinding) continue;
    if (row.finding.blocksAcceptance && !findings[row.currentFinding - 1].blocksAcceptance)
      throw new Error(
        `Open blocker ${row.reference} cannot be downgraded. Keep it blocking or explain its disposition.`,
      );
    linked.add(row.currentFinding);
  }
  const supplied = appendBlockerEvidence(args, findings, reconciliation);
  if (args.coverage.status === "unbounded") return;
  for (const [index, finding] of findings.entries()) {
    if (finding.blocksAcceptance && !linked.has(index + 1) && !supplied.has(index + 1))
      throw new Error(
        `New blocker ${index + 1} needs a blockerLinks entry explaining the fix or predecessor reference. Use unbounded coverage if attribution is unclear.`,
      );
  }
}

function normalize(args: Input, context: ReconciliationContext) {
  const fields = normalizeSubmissionFields(args as ReviewSubmissionInput);
  const { reconciliation, obligations } = reconcile(args.reconciliation, context, fields.findings);
  const { accepted, reopened } = reconcileLimitations(
    context.accepted,
    args.reopened,
    fields.findings,
    reconciliation.filter((entry) => entry.disposition === "accepted"),
  );
  attributeBlockers(args, fields.findings, reconciliation);
  if (args.blockerLinks?.length) assertLimitationsClosed(accepted, fields.findings);
  const result = assessVerification({
    replay: context.replay,
    coverage: focusedCoverage(args.coverage),
    criteriaCoverage: fields.criteriaCoverage,
    findings: fields.findings,
    reconciliation,
  });
  return { ...result, ...fields, reconciliation, obligations, accepted, reopened };
}

/** Validated partial assessment, including derived outcome and current finding counts. */
export type VerificationSubmission = ReturnType<typeof normalize>;

/** Investigation and recovery share a model-only terminal pair and the current packet evidence gate. */
export function verificationSubmissionTools(
  invocation: ReviewerTaskInput,
  context: ReconciliationContext,
  messages: () => AgentRunSessionView["messages"],
) {
  const terminal: ReviewRecoveryTerminalState = {
    requiresCurrentEvidence: (id) => hasEvidenceBeforeSubmission(invocation, messages(), id),
  };
  const submission: { value?: VerificationSubmission } = {};
  const tool = defineTool<
    typeof REVIEW_CHILD_TOOL_SPECS.submitReview.parameters,
    VerificationSubmission | { reason: string }
  >({
    ...REVIEW_CHILD_TOOL_SPECS.submitReview,
    execute: async (id, args) => {
      terminal.executions = (terminal.executions ?? 0) + 1;
      if (!Value.Check(parameters, args)) throw invalidSubmission("verification", parameters, args);
      return deliverReviewSubmission(id, submission, normalize(args, context), terminal);
    },
  });
  return { tool, submission, terminal, decline: createReviewRecoveryDeclineTool(terminal) };
}
