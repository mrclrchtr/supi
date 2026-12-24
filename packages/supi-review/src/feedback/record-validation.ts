import {
  FINDING_CORRECTNESS,
  FINDING_RELEVANCE,
  type FindingCorrectness,
  type FindingRelevance,
  REVIEW_FEEDBACK_ENTRY_TYPE,
  REVIEW_FEEDBACK_RECORD_VERSION,
  type ReviewFeedbackRecord,
  type ReviewFindingAssessment,
} from "./records.ts";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isCorrectness(value: unknown): value is FindingCorrectness {
  return typeof value === "string" && (FINDING_CORRECTNESS as readonly string[]).includes(value);
}

function isRelevance(value: unknown): value is FindingRelevance {
  return typeof value === "string" && (FINDING_RELEVANCE as readonly string[]).includes(value);
}

function isFindingPosition(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isFindingReference(value: unknown): boolean {
  return (
    isObject(value) &&
    isNonEmptyString(value.taskId) &&
    isFindingPosition(value.findingPosition) &&
    (value.executionId === undefined || isNonEmptyString(value.executionId))
  );
}

function isAssessment(value: unknown): value is ReviewFindingAssessment {
  if (!isObject(value)) return false;
  if (
    !isNonEmptyString(value.taskId) ||
    !isFindingPosition(value.findingPosition) ||
    !isCorrectness(value.correctness) ||
    !isRelevance(value.relevance)
  ) {
    return false;
  }
  return value.duplicateOf === undefined || isFindingReference(value.duplicateOf);
}

function isRecord(value: unknown): value is ReviewFeedbackRecord {
  if (!isObject(value)) return false;
  if (
    value.version !== REVIEW_FEEDBACK_RECORD_VERSION ||
    value.kind !== "review-feedback" ||
    !isNonEmptyString(value.executionId) ||
    !isTimestamp(value.recordedAt)
  ) {
    return false;
  }
  if (value.assessingModelId !== undefined && !isNonEmptyString(value.assessingModelId)) {
    return false;
  }
  if (!Array.isArray(value.assessments) || value.assessments.length === 0) return false;
  return value.assessments.every(isAssessment);
}

/**
 * Extract the persisted feedback record payload from one session entry, or undefined for
 * unrelated entries.
 */
export function feedbackEntryData(entry: unknown): { data: unknown } | undefined {
  if (!isObject(entry)) return undefined;
  if (entry.type !== "custom" || entry.customType !== REVIEW_FEEDBACK_ENTRY_TYPE) return undefined;
  return { data: entry.data };
}

/** Validate one persisted feedback record against the current versioned schema. */
export function parseReviewFeedbackRecord(data: unknown): ReviewFeedbackRecord | undefined {
  return isRecord(data) ? data : undefined;
}
