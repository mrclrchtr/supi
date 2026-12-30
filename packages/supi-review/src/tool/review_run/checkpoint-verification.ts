import { Value } from "typebox/value";
import { type AcceptedLimitation, assessVerification } from "../../assessment.ts";
import { formatFindingReference, isFindingReference } from "../../reconciliation-types.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";
import type { ReviewFinding } from "../../types.ts";
import { stableJson } from "./checkpoint.ts";
import { verificationCheckpointResult } from "./checkpoint-carry.ts";
import type { ReviewCheckpoint, ReviewCheckpointResult } from "./checkpoint-types.ts";
import { reconcileLimitations } from "./limitations.ts";
import { normalizeStoredFollowUpData } from "./reconciliation.ts";
import { reviewSubmissionSchema, verificationSubmissionSchema } from "./schemas.ts";
import {
  isRecord,
  normalizeFinding,
  normalizeSubmissionFields,
  type ReviewSubmissionInput,
  requireText,
} from "./submission-fields.ts";

function acceptedEntry(entry: Record<string, unknown>): AcceptedLimitation {
  if (
    !isFindingReference(entry.reference) ||
    typeof entry.authorization !== "string" ||
    typeof entry.explanation !== "string" ||
    entry.currentFinding !== undefined
  ) {
    throw new Error("Invalid saved authorization.");
  }
  const limit = REVIEW_LIMITS.reconciliationExplanationCharacters;
  return {
    disposition: "accepted",
    reference: entry.reference,
    authorization: requireText(entry.authorization, "Authorization", limit),
    explanation: requireText(entry.explanation, "Explanation", limit),
    finding: normalizeFinding(entry.finding, "Accepted finding"),
  };
}

/** Validate submitted dispositions before deriving the independent binding carry. */
function submittedReconciliation(task: Record<string, unknown>, findings: ReviewFinding[]) {
  if (!Array.isArray(task.reconciliation)) throw new Error("Missing saved reconciliation.");
  const ordinary: unknown[] = [];
  const accepted: AcceptedLimitation[] = [];
  for (const entry of task.reconciliation) {
    if (!isRecord(entry)) throw new Error("Invalid saved reconciliation.");
    if (entry.disposition === "accepted") accepted.push(acceptedEntry(entry));
    else ordinary.push(entry);
  }
  const normalized = normalizeStoredFollowUpData({
    reconciliation: ordinary,
    obligations: task.obligations,
    findings,
  });
  const entries = [...(normalized.reconciliation ?? []), ...accepted];
  const byRef = new Map(entries.map((entry) => [entry.reference, entry]));
  const reconciliation = task.reconciliation.map((entry) => {
    const item = byRef.get(entry.reference);
    if (!item || stableJson(entry) !== stableJson(item))
      throw new Error("Invalid saved disposition.");
    return item;
  });
  return { reconciliation, obligations: normalized.obligations, accepted };
}

/** Recompute the partial decision, references and closed history from the validated parent. */
export function validateVerificationResult(
  task: Record<string, unknown>,
  stored: Record<string, unknown>,
  predecessor: ReviewCheckpoint,
  replay: boolean,
): { result: ReviewCheckpointResult } | { error: string } {
  const invalid = { error: "Saved Review verification checkpoint is inconsistent." };
  try {
    const { summary, findings, criteriaCoverage, coverage, reopened } = task;
    const submission = { summary, findings, criteriaCoverage };
    const schema = verificationSubmissionSchema.properties;
    if (
      task.assessment !== "verification" ||
      "verdict" in task ||
      "verdict" in stored ||
      !Value.Check(reviewSubmissionSchema, submission) ||
      !Value.Check(schema.coverage, coverage) ||
      !Array.isArray(reopened) ||
      !Value.Check(schema.reopened, reopened) ||
      (coverage.status === "complete" && "reason" in coverage)
    )
      return invalid;
    const fields = normalizeSubmissionFields(submission as ReviewSubmissionInput);
    const { reconciliation, obligations, accepted } = submittedReconciliation(
      task,
      fields.findings,
    );
    const { accepted: limitations } = reconcileLimitations(
      predecessor.result.accepted,
      reopened,
      fields.findings,
      accepted,
    );
    const decision = assessVerification({
      replay,
      ...fields,
      reconciliation,
      coverage:
        coverage.status === "complete"
          ? { status: "complete", checked: coverage.checked, excluded: coverage.excluded }
          : {
              ...coverage,
              status: coverage.status,
              reason: requireText(
                coverage.reason ?? "",
                "Coverage reason",
                REVIEW_LIMITS.reconciliationExplanationCharacters,
              ),
            },
    });
    const start = predecessor.result.nextFindingNumber;
    const references = fields.findings.map((_, index) => formatFindingReference(start + index));
    if (
      task.outcome !== decision.outcome ||
      stableJson(task.accepted) !== stableJson(limitations) ||
      stableJson(task.findingCounts) !== stableJson(fields.findingCounts) ||
      stableJson(task.findingReferences) !== stableJson(references)
    )
      return invalid;
    const result = verificationCheckpointResult(
      { ...decision, ...fields, reconciliation, obligations, accepted: limitations, reopened },
      references,
      start + references.length,
      predecessor,
    );
    return stableJson(result) === stableJson(stored) ? { result } : invalid;
  } catch {
    return invalid;
  }
}
