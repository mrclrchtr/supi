import type { PiSessionBoundary } from "../session-boundary.ts";
import { type CompleteReviewReport, resolveReviewReport } from "./complete-report.ts";
import { feedbackEntryData, parseReviewFeedbackRecord } from "./record-validation.ts";
import {
  type FindingReference,
  findingReferenceKey,
  REVIEW_FEEDBACK_ENTRY_TYPE,
  REVIEW_FEEDBACK_RECORD_VERSION,
  type ReviewFeedbackRecord,
  type ReviewFindingAssessment,
  sameFindingReference,
} from "./records.ts";

/** Which parts of one submitted assessment can reference an invalid finding. */
export const REVIEW_FEEDBACK_REJECTION_FIELDS = ["finding", "duplicateOf"] as const;
/** Which part of one submitted assessment referenced an invalid finding. */
export type ReviewFeedbackRejectionField = (typeof REVIEW_FEEDBACK_REJECTION_FIELDS)[number];

/** Reasons a submitted assessment reference can be rejected. */
export const REVIEW_FEEDBACK_REJECTION_REASONS = ["unknown", "foreign", "self", "cycle"] as const;
/** Why one submitted assessment reference was rejected. */
export type ReviewFeedbackRejectionReason = (typeof REVIEW_FEEDBACK_REJECTION_REASONS)[number];

/** One rejected assessment with its address and structured diagnostic. */
export interface ReviewFeedbackRejection extends FindingReference {
  field: ReviewFeedbackRejectionField;
  reason: ReviewFeedbackRejectionReason;
}

/** Reasons a submission could not record assessments at all. */
export const REVIEW_FEEDBACK_UNAVAILABLE_REASONS = [
  "report-not-found",
  "report-incomplete",
  "ownership-changed",
  "persistence-failed",
] as const;
/** Why a submission could not record assessments at all. */
export type ReviewFeedbackUnavailableReason = (typeof REVIEW_FEEDBACK_UNAVAILABLE_REASONS)[number];

/** Outcomes of one review_feedback submission. */
export const REVIEW_FEEDBACK_OUTCOMES = ["recorded", "invalid", "unavailable"] as const;
/** State of one review_feedback submission. */
export type ReviewFeedbackOutcomeKind = (typeof REVIEW_FEEDBACK_OUTCOMES)[number];

/** Typed outcome of one review_feedback submission, independent of model-facing content. */
export interface ReviewFeedbackOutcome {
  readonly executionId: string;
  readonly outcome: ReviewFeedbackOutcomeKind;
  /** Accepted assessments from this submission. */
  readonly recorded: readonly ReviewFindingAssessment[];
  readonly rejected: readonly ReviewFeedbackRejection[];
  /** Findings of the complete report that remain unassessed after this submission. */
  readonly missing: readonly FindingReference[];
  readonly unavailableReason?: ReviewFeedbackUnavailableReason;
}

/** One review_feedback submission against the owning session branch. */
export interface ReviewFeedbackSubmission {
  readonly session: PiSessionBoundary;
  readonly executionId: string;
  readonly assessments: readonly ReviewFindingAssessment[];
  readonly assessingModelId?: string;
}

function unavailable(
  submission: ReviewFeedbackSubmission,
  reason: ReviewFeedbackUnavailableReason,
): ReviewFeedbackOutcome {
  return {
    executionId: submission.executionId,
    outcome: "unavailable",
    recorded: [],
    rejected: [],
    missing: [],
    unavailableReason: reason,
  };
}

function effectiveAssessments(
  branch: readonly unknown[],
  report: CompleteReviewReport,
): Map<string, ReviewFindingAssessment> {
  const effective = new Map<string, ReviewFindingAssessment>();
  for (const entry of branch) {
    const entryRecipient = feedbackEntryData(entry);
    if (!entryRecipient) continue;
    const record = parseReviewFeedbackRecord(entryRecipient.data);
    if (!record || record.executionId !== report.executionId) continue;
    for (const assessment of record.assessments) {
      if (report.findingKeys.has(findingReferenceKey(assessment))) {
        effective.set(findingReferenceKey(assessment), assessment);
      }
    }
  }
  return effective;
}

function missingFindings(
  report: CompleteReviewReport,
  effective: ReadonlyMap<string, ReviewFindingAssessment>,
): FindingReference[] {
  return report.findings.filter((reference) => !effective.has(findingReferenceKey(reference)));
}

function sameAssessment(
  previous: ReviewFindingAssessment | undefined,
  next: ReviewFindingAssessment,
): boolean {
  if (!previous) return false;
  if (previous.correctness !== next.correctness || previous.relevance !== next.relevance) {
    return false;
  }
  if (previous.duplicateOf === undefined || next.duplicateOf === undefined) {
    return previous.duplicateOf === next.duplicateOf;
  }
  return sameFindingReference(previous.duplicateOf, next.duplicateOf);
}

function duplicateCycle(
  effective: ReadonlyMap<string, ReviewFindingAssessment>,
  key: string,
  targetKey: string,
): boolean {
  let current: string | undefined = targetKey;
  const visited = new Set<string>();
  while (current !== undefined) {
    if (current === key) return true;
    if (visited.has(current)) return false;
    visited.add(current);
    const duplicateOf: FindingReference | undefined = effective.get(current)?.duplicateOf;
    current = duplicateOf ? findingReferenceKey(duplicateOf) : undefined;
  }
  return false;
}

function invalidAssessment(
  report: CompleteReviewReport,
  effective: ReadonlyMap<string, ReviewFindingAssessment>,
  assessment: ReviewFindingAssessment,
): ReviewFeedbackRejection | undefined {
  const reference: FindingReference = {
    taskId: assessment.taskId,
    findingPosition: assessment.findingPosition,
  };
  const key = findingReferenceKey(reference);
  if (!report.findingKeys.has(key)) {
    return {
      ...reference,
      field: "finding",
      reason: report.otherFindingKeys.has(key) ? "foreign" : "unknown",
    };
  }
  const duplicateOf = assessment.duplicateOf;
  if (!duplicateOf) return undefined;
  const duplicateKey = findingReferenceKey(duplicateOf);
  if (!report.findingKeys.has(duplicateKey)) {
    return {
      ...reference,
      field: "duplicateOf",
      reason: report.otherFindingKeys.has(duplicateKey) ? "foreign" : "unknown",
    };
  }
  if (sameFindingReference(duplicateOf, reference)) {
    return { ...reference, field: "duplicateOf", reason: "self" };
  }
  if (duplicateCycle(effective, key, duplicateKey)) {
    return { ...reference, field: "duplicateOf", reason: "cycle" };
  }
  return undefined;
}

function branchHasRecord(branch: readonly unknown[], record: ReviewFeedbackRecord): boolean {
  return branch.some((entry) => {
    const payload = feedbackEntryData(entry);
    if (!payload) return false;
    const parsed = parseReviewFeedbackRecord(payload.data);
    return (
      parsed !== undefined &&
      parsed.executionId === record.executionId &&
      parsed.recordedAt === record.recordedAt
    );
  });
}

interface AssessmentBatch {
  recorded: ReviewFindingAssessment[];
  changed: ReviewFindingAssessment[];
  rejected: ReviewFeedbackRejection[];
}

function applyAssessments(
  report: CompleteReviewReport,
  effective: Map<string, ReviewFindingAssessment>,
  assessments: readonly ReviewFindingAssessment[],
): AssessmentBatch {
  const recorded: ReviewFindingAssessment[] = [];
  const changed: ReviewFindingAssessment[] = [];
  const rejected: ReviewFeedbackRejection[] = [];
  for (const assessment of assessments) {
    const rejection = invalidAssessment(report, effective, assessment);
    if (rejection) {
      rejected.push(rejection);
      continue;
    }
    const key = findingReferenceKey(assessment);
    const previous = effective.get(key);
    recorded.push(assessment);
    if (!sameAssessment(previous, assessment)) changed.push(assessment);
    effective.set(key, assessment);
  }
  return { recorded, changed, rejected };
}

function persistAssessments(
  submission: ReviewFeedbackSubmission,
  ownerSessionId: string,
  report: CompleteReviewReport,
  changed: readonly ReviewFindingAssessment[],
): ReviewFeedbackUnavailableReason | undefined {
  if (changed.length === 0) return undefined;
  const record: ReviewFeedbackRecord = {
    version: REVIEW_FEEDBACK_RECORD_VERSION,
    kind: "review-feedback",
    executionId: report.executionId,
    recordedAt: new Date().toISOString(),
    ...(submission.assessingModelId ? { assessingModelId: submission.assessingModelId } : {}),
    assessments: [...changed],
  };
  try {
    if (submission.session.sessionId() !== ownerSessionId) return "ownership-changed";
    if (resolveReviewReport(submission.session.branch(), report.executionId).kind !== "complete") {
      return "ownership-changed";
    }
    submission.session.appendEntry(REVIEW_FEEDBACK_ENTRY_TYPE, record);
    return branchHasRecord(submission.session.branch(), record) ? undefined : "persistence-failed";
  } catch {
    return "persistence-failed";
  }
}

/**
 * Validate one review_feedback submission against the complete available report on the owning
 * session branch and persist the accepted assessments as one compact custom entry.
 */
export function recordReviewFeedback(submission: ReviewFeedbackSubmission): ReviewFeedbackOutcome {
  const ownerSessionId = submission.session.sessionId();
  if (!ownerSessionId) return unavailable(submission, "ownership-changed");
  const branch = submission.session.branch();
  const resolution = resolveReviewReport(branch, submission.executionId);
  if (resolution.kind !== "complete") {
    return unavailable(
      submission,
      resolution.kind === "incomplete" ? "report-incomplete" : "report-not-found",
    );
  }
  const { report } = resolution;
  const effective = effectiveAssessments(branch, report);
  const { recorded, changed, rejected } = applyAssessments(
    report,
    effective,
    submission.assessments,
  );
  const failure = persistAssessments(submission, ownerSessionId, report, changed);
  if (failure) return unavailable(submission, failure);
  return {
    executionId: report.executionId,
    outcome: rejected.length > 0 ? "invalid" : "recorded",
    recorded,
    rejected,
    missing: missingFindings(report, effective),
  };
}
