import { REVIEW_THINKING_LEVELS } from "../thinking.ts";
import type { ReviewMode } from "../types.ts";
import {
  REVIEW_PILOT_ENTRY_TYPE,
  REVIEW_PILOT_RECORD_VERSION,
  type ReviewPilotCompletionRecord,
  type ReviewPilotDelivery,
  type ReviewPilotRecord,
  type ReviewPilotStartRecord,
  type ReviewPilotTaskObservation,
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

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isThinkingLevel(value: unknown): boolean {
  return typeof value === "string" && (REVIEW_THINKING_LEVELS as readonly string[]).includes(value);
}

function isReviewMode(value: unknown): value is ReviewMode {
  return value === "change" || value === "state";
}

function isDelivery(value: unknown): value is ReviewPilotDelivery {
  return value === "foreground" || value === "background";
}

function isReviewStatus(value: unknown): value is ReviewPilotCompletionRecord["status"] {
  return value === "completed" || value === "failed" || value === "canceled";
}

function isTaskStatus(value: unknown): value is ReviewPilotTaskObservation["status"] {
  return value === "completed" || value === "failed" || value === "canceled" || value === "timeout";
}

function isTaskVerdict(value: unknown): boolean {
  return (
    value === "pass" ||
    value === "pass_with_findings" ||
    value === "issues" ||
    value === "incomplete"
  );
}

function isCriteriaCoverageStatus(value: unknown): boolean {
  return value === "complete" || value === "incomplete";
}

function isDiffStats(value: unknown): boolean {
  return (
    isObject(value) &&
    isNonNegativeNumber(value.files) &&
    isNonNegativeNumber(value.additions) &&
    isNonNegativeNumber(value.deletions)
  );
}

function isProfile(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function isTaskIdentity(value: unknown): boolean {
  return (
    isObject(value) &&
    isNonEmptyString(value.taskId) &&
    isReviewMode(value.mode) &&
    isProfile(value.profile)
  );
}

function isTaskObservation(value: unknown): value is ReviewPilotTaskObservation {
  if (
    !isObject(value) ||
    !isNonEmptyString(value.taskId) ||
    !isReviewMode(value.mode) ||
    !isProfile(value.profile) ||
    !isTaskStatus(value.status) ||
    !isNonEmptyString(value.modelId) ||
    !isThinkingLevel(value.requestedThinkingLevel) ||
    !isThinkingLevel(value.effectiveThinkingLevel)
  ) {
    return false;
  }
  if (value.durationMs !== undefined && !isNonNegativeNumber(value.durationMs)) return false;
  if (value.status !== "completed") return true;
  return isTaskVerdict(value.verdict) && isCriteriaCoverageStatus(value.criteriaCoverage);
}

function isReviewerIdentity(value: unknown): boolean {
  return (
    isObject(value) &&
    isNonEmptyString(value.modelId) &&
    isThinkingLevel(value.requestedThinkingLevel)
  );
}

function isStartRecord(value: unknown): value is ReviewPilotStartRecord {
  if (!isObject(value)) return false;
  if (value.version !== REVIEW_PILOT_RECORD_VERSION || value.kind !== "review-start") {
    return false;
  }
  if (
    !isNonEmptyString(value.executionId) ||
    !isTimestamp(value.startedAt) ||
    !isDelivery(value.delivery) ||
    !isNonEmptyString(value.projectKey)
  ) {
    return false;
  }
  if (!isReviewerIdentity(value.reviewer)) return false;
  return Array.isArray(value.tasks) && value.tasks.every(isTaskIdentity);
}

function isCompletionRecord(value: unknown): value is ReviewPilotCompletionRecord {
  if (!isObject(value)) return false;
  if (value.version !== REVIEW_PILOT_RECORD_VERSION || value.kind !== "review-completion") {
    return false;
  }
  if (
    !isNonEmptyString(value.executionId) ||
    !isTimestamp(value.startedAt) ||
    !isTimestamp(value.settledAt) ||
    !isNonNegativeNumber(value.durationMs) ||
    !isDelivery(value.delivery) ||
    !isNonEmptyString(value.projectKey) ||
    !isReviewStatus(value.status)
  ) {
    return false;
  }
  if (value.changeSize !== undefined && !isDiffStats(value.changeSize)) return false;
  if (!isObject(value.reviewer) || !isReviewerIdentity(value.reviewer)) return false;
  if (
    value.reviewer.effectiveThinkingLevel !== undefined &&
    !isThinkingLevel(value.reviewer.effectiveThinkingLevel)
  ) {
    return false;
  }
  return Array.isArray(value.tasks) && value.tasks.every(isTaskObservation);
}

/**
 * Extract the persisted pilot record payload from one session entry, or undefined for unrelated
 * entries. Every pilot entry counts as a record even when its payload is invalid.
 */
export function pilotEntryData(entry: unknown): { data: unknown } | undefined {
  if (!isObject(entry)) return undefined;
  if (entry.type !== "custom" || entry.customType !== REVIEW_PILOT_ENTRY_TYPE) return undefined;
  return { data: entry.data };
}

/** Validate one persisted pilot record against the current versioned schema. */
export function parsePilotRecord(data: unknown): ReviewPilotRecord | undefined {
  if (isStartRecord(data)) return data;
  if (isCompletionRecord(data)) return data;
  return undefined;
}
