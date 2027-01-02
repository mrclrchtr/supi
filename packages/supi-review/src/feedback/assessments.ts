import { readReviewEntry } from "../comparison/entries.ts";
import { comparisonMembers, submittedAssessments } from "../comparison/members.ts";
import type { PiSessionBoundary } from "../session-boundary.ts";
import { type CompleteReviewReport, resolveReviewReport } from "./complete-report.ts";
import { DUPLICATE_LINK_REJECTION_REASONS, duplicateLinkRejection } from "./duplicate-links.ts";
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
export const REVIEW_FEEDBACK_REJECTION_REASONS = [
  ...DUPLICATE_LINK_REJECTION_REASONS,
  "pending",
] as const;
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
  "feedback-disabled",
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
  /** Whether the live Review settings permit Feedback at submission time. */
  readonly feedbackEnabled?: boolean;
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

interface FeedbackReport extends CompleteReviewReport {
  effective: Map<string, ReviewFindingAssessment>;
}

function effectiveReports(
  branch: readonly unknown[],
  report: CompleteReviewReport,
  members: ReadonlyMap<string, string>,
): Map<string, FeedbackReport> {
  const reports = new Map<string, FeedbackReport>();
  reports.set(report.executionId, { ...report, effective: new Map() });
  const primary = members.get(report.executionId);
  for (const [id, anchor] of members) {
    if (anchor !== primary || id === report.executionId) continue;
    const resolution = resolveReviewReport(branch, id);
    if (resolution.kind === "complete")
      reports.set(id, { ...resolution.report, effective: new Map() });
  }
  for (const [index, entry] of branch.entries()) {
    const saved = readReviewEntry(entry);
    if (saved?.kind !== "feedback") continue;
    const { record } = saved;
    const source = reports.get(record.executionId);
    if (!source) continue;
    applyAssessments(
      source,
      reports,
      submittedAssessments(record, () => branch.slice(0, index)),
    );
  }
  return reports;
}

/** Resolve actual parent judgments, including corrections, without fabricating feedback. */
export function assessmentLookup(branch: readonly unknown[]) {
  const { members } = comparisonMembers(branch);
  const cache = new Map<string, FeedbackReport>();
  return (executionId: string, reference: FindingReference) => {
    if (!cache.has(executionId)) {
      const resolved = resolveReviewReport(branch, executionId);
      if (resolved.kind !== "complete") return;
      for (const [id, report] of effectiveReports(branch, resolved.report, members))
        cache.set(id, report);
    }
    return cache.get(executionId)?.effective.get(findingReferenceKey(reference));
  };
}

function missingFindings(
  report: CompleteReviewReport,
  effective: ReadonlyMap<string, ReviewFindingAssessment>,
): FindingReference[] {
  return report.findings.filter((reference) => {
    const key = findingReferenceKey(reference);
    return !effective.has(key) && !report.reusedFindingKeys.has(key);
  });
}

function sameAssessment(
  previous: ReviewFindingAssessment | undefined,
  next: ReviewFindingAssessment,
  executionId: string,
): boolean {
  if (!previous) return false;
  if (previous.correctness !== next.correctness || previous.relevance !== next.relevance) {
    return false;
  }
  if (previous.duplicateOf === undefined || next.duplicateOf === undefined) {
    return previous.duplicateOf === next.duplicateOf;
  }
  return (
    (previous.duplicateOf.executionId ?? executionId) ===
      (next.duplicateOf.executionId ?? executionId) &&
    sameFindingReference(previous.duplicateOf, next.duplicateOf)
  );
}

function invalidAssessment(
  report: CompleteReviewReport,
  reports: ReadonlyMap<string, FeedbackReport>,
  assessment: ReviewFindingAssessment,
  localOnly: boolean,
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
  if (
    localOnly &&
    duplicateOf.executionId !== undefined &&
    duplicateOf.executionId !== report.executionId
  )
    return { ...reference, field: "duplicateOf", reason: "foreign" };
  const reason = duplicateLinkRejection({
    executionId: report.executionId,
    otherFindingKeys: report.otherFindingKeys,
    reports,
    reference,
    duplicateOf,
  });
  return reason ? { ...reference, field: "duplicateOf", reason } : undefined;
}

function branchHasRecord(branch: readonly unknown[], record: ReviewFeedbackRecord): boolean {
  return branch.some((entry) => {
    const saved = readReviewEntry(entry);
    return (
      saved?.kind === "feedback" &&
      saved.record.executionId === record.executionId &&
      saved.record.recordedAt === record.recordedAt
    );
  });
}

interface AssessmentBatch {
  recorded: ReviewFindingAssessment[];
  changed: ReviewFindingAssessment[];
  rejected: ReviewFeedbackRejection[];
}

function applyAssessments(
  report: FeedbackReport,
  reports: ReadonlyMap<string, FeedbackReport>,
  assessments: readonly ReviewFindingAssessment[],
  {
    localOnly = false,
    pending,
  }: { localOnly?: boolean; pending?: ReadonlyMap<string, string> | undefined } = {},
): AssessmentBatch {
  const { effective } = report;
  const recorded: ReviewFindingAssessment[] = [];
  const changed: ReviewFindingAssessment[] = [];
  const rejected: ReviewFeedbackRejection[] = [];
  for (const assessment of assessments) {
    const rejection = invalidAssessment(report, reports, assessment, localOnly);
    if (rejection) {
      const target = assessment.duplicateOf?.executionId;
      if (
        rejection.field === "duplicateOf" &&
        rejection.reason === "foreign" &&
        target &&
        pending?.has(target)
      )
        rejection.reason = "pending";
      rejected.push(rejection);
      continue;
    }
    const key = findingReferenceKey(assessment);
    const previous = effective.get(key);
    recorded.push(assessment);
    if (!sameAssessment(previous, assessment, report.executionId)) changed.push(assessment);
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
  if (submission.feedbackEnabled === false) return unavailable(submission, "feedback-disabled");
  const ownerSessionId = submission.session.sessionId();
  if (!ownerSessionId) return unavailable(submission, "ownership-changed");
  const branch = submission.session.branch();
  const resolution = resolveReviewReport(branch, submission.executionId);
  if (resolution.kind !== "complete") {
    return unavailable(
      submission,
      resolution.kind === "incomplete"
        ? "report-incomplete"
        : resolution.kind === "unowned"
          ? "ownership-changed"
          : "report-not-found",
    );
  }
  const { members, owners, pending } = comparisonMembers(branch);
  const reports = effectiveReports(branch, resolution.report, members);
  const report = reports.get(submission.executionId);
  if (!report) return unavailable(submission, "ownership-changed");
  // A fork inherits saved judgments, but cannot create links for its predecessor's comparison.
  const owned = owners.get(report.executionId) === ownerSessionId;
  const waiting = owned
    ? new Map([...pending].filter(([, primary]) => primary === members.get(report.executionId)))
    : undefined;
  const { recorded, changed, rejected } = applyAssessments(
    report,
    reports,
    submission.assessments,
    { localOnly: !owned, pending: waiting },
  );
  const failure = persistAssessments(submission, ownerSessionId, report, changed);
  if (failure) return unavailable(submission, failure);
  return {
    executionId: report.executionId,
    outcome: rejected.length > 0 ? "invalid" : "recorded",
    recorded,
    rejected,
    missing: missingFindings(report, report.effective),
  };
}
