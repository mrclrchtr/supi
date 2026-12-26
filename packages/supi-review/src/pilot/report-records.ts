import type { ReviewFeedbackRecord } from "../feedback/records.ts";
import { REVIEW_THINKING_LEVELS } from "../thinking.ts";
import type { FindingCounts, ReviewMode, TaskVerdict } from "../types.ts";
import {
  REVIEW_PILOT_ENTRY_TYPE,
  REVIEW_PILOT_FROZEN_ENTRY_TYPE,
  REVIEW_PILOT_RECORD_VERSION,
  type ReviewPilotCompletionRecord,
  type ReviewPilotDelivery,
  type ReviewPilotFindingObservation,
  type ReviewPilotFrozenRecord,
  type ReviewPilotRecord,
  type ReviewPilotRecoveryAttemptObservation,
  type ReviewPilotRecoveryObservation,
  type ReviewPilotStartRecord,
  type ReviewPilotTaskIdentity,
  type ReviewPilotTaskObservation,
  recoveryObservationStatus,
} from "./records.ts";
import { validReminder } from "./submission-reminder.ts";

/** One valid persisted feedback record encountered in a saved session file. */
export interface ReviewPilotFeedbackObservation {
  readonly sourceIndex: number;
  readonly entryIndex: number;
  readonly record: ReviewFeedbackRecord;
}

/** One selected Review pilot record entry anchoring a session history. */
export interface ReviewPilotAnchorObservation {
  readonly sourceIndex: number;
  readonly entryIndex: number;
}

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

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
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

function isTaskVerdict(value: unknown): value is TaskVerdict {
  return (
    value === "pass" ||
    value === "pass_with_findings" ||
    value === "issues" ||
    value === "incomplete"
  );
}

function isCriteriaCoverageStatus(value: unknown): value is "complete" | "incomplete" {
  return value === "complete" || value === "incomplete";
}

function isFindingImpact(value: unknown): boolean {
  return value === "low" || value === "medium" || value === "high";
}

function isFindingEffort(value: unknown): boolean {
  return value === "small" || value === "medium" || value === "large";
}

function isFailureCode(value: unknown): boolean {
  return (
    value === "session-creation-failed" ||
    value === "prompt-rejected" ||
    value === "missing-structured-output" ||
    value === "provider-error" ||
    value === "unexpected-runner-failure"
  );
}

function isDiffStats(value: unknown): boolean {
  return (
    isObject(value) &&
    isNonNegativeInteger(value.files) &&
    isNonNegativeInteger(value.additions) &&
    isNonNegativeInteger(value.deletions)
  );
}

function isProfile(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function isTaskIdentity(value: unknown): value is ReviewPilotTaskIdentity {
  return (
    isObject(value) &&
    isNonEmptyString(value.taskId) &&
    (value.startingModelId === undefined || isNonEmptyString(value.startingModelId)) &&
    isReviewMode(value.mode) &&
    isProfile(value.profile)
  );
}

function isTaskIdentityList(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  const taskIds: string[] = [];
  for (const task of value) {
    if (!isTaskIdentity(task)) return false;
    taskIds.push(task.taskId);
  }
  return new Set(taskIds).size === taskIds.length;
}

function isFindingObservation(value: unknown): value is ReviewPilotFindingObservation {
  return (
    isObject(value) &&
    isNonNegativeInteger(value.position) &&
    typeof value.blocksAcceptance === "boolean" &&
    isFindingImpact(value.impact) &&
    isFindingEffort(value.effort) &&
    typeof value.confidence === "number" &&
    Number.isFinite(value.confidence) &&
    value.confidence >= 0 &&
    value.confidence <= 1
  );
}

function isFindingCounts(value: unknown): value is FindingCounts {
  if (!isObject(value) || !isObject(value.byImpact)) return false;
  const { total, blocking, nonBlocking, byImpact } = value;
  if (
    !isNonNegativeInteger(total) ||
    !isNonNegativeInteger(blocking) ||
    !isNonNegativeInteger(nonBlocking)
  ) {
    return false;
  }
  if (
    !isNonNegativeInteger(byImpact.low) ||
    !isNonNegativeInteger(byImpact.medium) ||
    !isNonNegativeInteger(byImpact.high)
  ) {
    return false;
  }
  return (
    blocking + nonBlocking === total && byImpact.low + byImpact.medium + byImpact.high === total
  );
}

function findingCountsMatchFindings(
  counts: FindingCounts,
  findings: readonly ReviewPilotFindingObservation[],
): boolean {
  let blocking = 0;
  const byImpact = { low: 0, medium: 0, high: 0 };
  for (const [index, finding] of findings.entries()) {
    if (finding.position !== index) return false;
    if (finding.blocksAcceptance) blocking++;
    byImpact[finding.impact]++;
  }
  return (
    counts.total === findings.length &&
    counts.blocking === blocking &&
    counts.nonBlocking === findings.length - blocking &&
    counts.byImpact.low === byImpact.low &&
    counts.byImpact.medium === byImpact.medium &&
    counts.byImpact.high === byImpact.high
  );
}

function expectedVerdict(counts: FindingCounts, coverage: "complete" | "incomplete"): TaskVerdict {
  if (counts.blocking > 0) return "issues";
  if (coverage === "incomplete" && counts.total > 0) return "incomplete";
  return counts.total > 0 ? "pass_with_findings" : "pass";
}

function isRecoveryOutcome(value: unknown): boolean {
  return (
    value === "submitted" ||
    value === "declined" ||
    value === "no-terminal-output" ||
    value === "model-switch-failed" ||
    value === "provider-failed"
  );
}

function isRecoveryAttempt(value: unknown): value is ReviewPilotRecoveryAttemptObservation {
  if (!isObject(value) || !isNonEmptyString(value.modelId) || !isRecoveryOutcome(value.outcome)) {
    return false;
  }
  if (value.kind === "fresh-inspection") return value.outcome !== "declined";
  return value.kind === "submission-recovery";
}

function isRecoveryStatus(value: unknown): boolean {
  return value === "succeeded" || value === "declined" || value === "exhausted";
}

function isRecoveryOrderValid(attempts: readonly ReviewPilotRecoveryAttemptObservation[]): boolean {
  for (const [index, attempt] of attempts.entries()) {
    const terminal = attempt.outcome === "submitted" || attempt.outcome === "declined";
    if (terminal && index !== attempts.length - 1) return false;
  }
  const inspections = attempts.filter((attempt) => attempt.kind === "fresh-inspection").length;
  return inspections <= 1 && (inspections === 0 || attempts[0]?.kind === "fresh-inspection");
}

function isRecovery(value: unknown): value is ReviewPilotRecoveryObservation {
  if (!isObject(value) || !isRecoveryStatus(value.status)) return false;
  if (!Array.isArray(value.attempts) || value.attempts.length === 0) return false;
  if (!value.attempts.every(isRecoveryAttempt)) return false;
  if (!isRecoveryOrderValid(value.attempts)) return false;
  return value.status === recoveryObservationStatus(value.attempts);
}

function isCompletedTaskObservation(value: Record<string, unknown>): boolean {
  const { verdict, verificationOutcome, criteriaCoverage, findingCounts, findings } = value;
  if (value.failureCode !== undefined || !isCriteriaCoverageStatus(criteriaCoverage)) return false;
  // Legacy full assessments may lack finding metadata.
  if (findingCounts === undefined && findings === undefined) {
    return verificationOutcome === undefined && isTaskVerdict(verdict);
  }
  if (!isFindingCounts(findingCounts)) return false;
  if (!Array.isArray(findings) || !findings.every(isFindingObservation)) return false;
  if (!findingCountsMatchFindings(findingCounts, findings)) return false;
  if (verificationOutcome === undefined) {
    return verdict === expectedVerdict(findingCounts, criteriaCoverage);
  }
  if (verdict !== undefined) return false;
  if (verificationOutcome === "full_review_required") return true;
  if (findingCounts.blocking > 0) return verificationOutcome === "issues";
  return (
    verificationOutcome === "incomplete" ||
    (verificationOutcome === "verified" && criteriaCoverage === "complete")
  );
}

function isIncompleteTaskObservation(value: Record<string, unknown>): boolean {
  if (
    value.verificationOutcome !== undefined ||
    value.verdict !== undefined ||
    value.criteriaCoverage !== undefined ||
    value.findingCounts !== undefined ||
    value.findings !== undefined
  ) {
    return false;
  }
  if (value.status === "failed") return value.failureCode !== undefined;
  return value.failureCode === undefined;
}

function isTaskObservation(value: unknown): value is ReviewPilotTaskObservation {
  if (!isObject(value)) return false;
  if (
    !isTaskIdentity(value) ||
    !isTaskStatus(value.status) ||
    !isNonEmptyString(value.modelId) ||
    !isThinkingLevel(value.requestedThinkingLevel) ||
    !isThinkingLevel(value.effectiveThinkingLevel)
  ) {
    return false;
  }
  if (value.durationMs !== undefined && !isNonNegativeNumber(value.durationMs)) return false;
  if (value.failureCode !== undefined && !isFailureCode(value.failureCode)) return false;
  if (value.recovery !== undefined && !isRecovery(value.recovery)) return false;
  return value.status === "completed"
    ? isCompletedTaskObservation(value)
    : isIncompleteTaskObservation(value);
}

function isTaskObservationList(value: unknown): value is ReviewPilotTaskObservation[] {
  if (!Array.isArray(value)) return false;
  const taskIds: string[] = [];
  for (const task of value) {
    if (!isTaskObservation(task)) return false;
    taskIds.push(task.taskId);
  }
  return new Set(taskIds).size === taskIds.length;
}

function isReviewerIdentity(value: unknown): boolean {
  return (
    isObject(value) &&
    isNonEmptyString(value.modelId) &&
    isThinkingLevel(value.requestedThinkingLevel)
  );
}

function isCompletionReviewer(value: unknown, requireEffective: boolean): boolean {
  if (!isObject(value)) return false;
  if (!isNonEmptyString(value.modelId) || !isThinkingLevel(value.requestedThinkingLevel)) {
    return false;
  }
  if (
    value.effectiveThinkingLevel !== undefined &&
    !isThinkingLevel(value.effectiveThinkingLevel)
  ) {
    return false;
  }
  return !requireEffective || value.effectiveThinkingLevel !== undefined;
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
  return isTaskIdentityList(value.tasks);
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
  if (!validReminder(value.submissionReminder)) return false;
  if (value.changeSize !== undefined && !isDiffStats(value.changeSize)) return false;
  if (!isTaskObservationList(value.tasks)) return false;
  if (value.status === "completed" && value.tasks.length === 0) return false;
  return isCompletionReviewer(
    value.reviewer,
    value.status === "completed" || value.tasks.length > 0,
  );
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

/** Read a versioned frozen observation. Callers validate evidence against the comparison. */
export function parseFrozenEntry(entry: unknown): ReviewPilotFrozenRecord | undefined {
  if (!isObject(entry) || entry.type !== "custom") return undefined;
  if (entry.customType !== REVIEW_PILOT_FROZEN_ENTRY_TYPE) return undefined;
  const data = entry.data as ReviewPilotFrozenRecord | undefined;
  if (data?.version !== REVIEW_PILOT_RECORD_VERSION) return undefined;
  return isNonEmptyString(data.executionId) ? data : undefined;
}

/** Validate one persisted pilot record against the current versioned schema. */
export function parsePilotRecord(data: unknown): ReviewPilotRecord | undefined {
  if (isStartRecord(data)) return data;
  if (isCompletionRecord(data)) return data;
  return undefined;
}

/** Whether one session entry is a valid persisted pilot observation of the given Review. */
export function isReviewPilotEntry(entry: unknown, executionId: string): boolean {
  const payload = pilotEntryData(entry);
  if (!payload) return false;
  const record = parsePilotRecord(payload.data);
  return record !== undefined && record.executionId === executionId;
}
