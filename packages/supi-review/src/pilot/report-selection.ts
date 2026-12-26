import { readReviewEntry } from "../comparison/entries.ts";
import {
  eligibleAdditional,
  eligiblePrimary,
  sameOwner,
  sameParticipant,
  validEvidence,
} from "../comparison/members.ts";
import type { SavedSession } from "../comparison/saved-session.ts";
import type {
  ReviewPilotCompletionRecord,
  ReviewPilotFrozenRecord,
  ReviewPilotStartRecord,
} from "./records.ts";
import { rate, timingSummary } from "./report-aggregate.ts";
import type { ReviewPilotJoinedReview } from "./report-assessments.ts";
import { summarizeCauses } from "./report-causes.ts";
import type { ReviewUsageIndex } from "./report-usage.ts";

interface SelectionInput {
  usage?: ReviewUsageIndex;
  branches: ReadonlyMap<string, ReadonlySet<number>>;
  sessions: readonly SavedSession[];
  joinedReviews: readonly ReviewPilotJoinedReview[];
  starts: ReadonlyMap<string, ReviewPilotStartRecord>;
  completions: ReadonlyMap<string, ReviewPilotCompletionRecord>;
  outsideCompletions: ReadonlyMap<string, ReviewPilotCompletionRecord>;
}

/** Frozen evidence after its own start, and launches after the primary they request. */
function* linkedEntries(session: SavedSession) {
  const entries = session.entries.map(readReviewEntry);
  const starts = new Map<string, number[]>();
  for (const [index, saved] of entries.entries()) {
    if (saved?.kind !== "start") continue;
    const id = saved.record.executionId;
    const indexes = starts.get(id) ?? [];
    indexes.push(index);
    starts.set(id, indexes);
  }
  for (const [index, saved] of entries.entries()) {
    if (saved?.kind !== "start" && saved?.kind !== "frozen") continue;
    const { executionId } = saved.record;
    const source = saved.kind === "start" ? saved.record.requestedPrimaryExecutionId : executionId;
    if (!source) continue;
    const ancestors = session.before(index);
    if (starts.get(source)?.some((start) => ancestors.has(start))) yield saved;
  }
}

function outsideAttempt(input: SelectionInput, record: ReviewPilotStartRecord, primary: string) {
  const anchor = input.starts.get(primary);
  return (
    anchor &&
    !input.starts.has(record.executionId) &&
    eligibleAdditional(record) &&
    sameOwner(anchor, record)
  );
}

/** Never combine a launch with a primary on a sibling branch. Frozen entries also cover pending Reviews. */
function selectionHistory(input: SelectionInput) {
  const frozen = new Map<string, ReviewPilotFrozenRecord>();
  const linked = new Set<string>();
  const outside = new Set<string>();
  for (const saved of input.sessions.flatMap((session) => [...linkedEntries(session)])) {
    const { record } = saved;
    if (saved.kind === "frozen") {
      frozen.set(record.executionId, saved.record);
      continue;
    }
    linked.add(record.executionId);
    const primary = saved.record.requestedPrimaryExecutionId;
    if (primary && outsideAttempt(input, saved.record, primary)) outside.add(primary);
  }
  return { frozen, linked, outside };
}

function changeKey(start: ReviewPilotStartRecord, evidence?: ReviewPilotFrozenRecord["evidence"]) {
  if (!validEvidence(evidence) || !start.tasks.some((task) => task.mode === "change")) return;
  const { fromCommit, toCommit, diffHash } = evidence;
  return JSON.stringify([start.projectKey, fromCommit, toCommit, diffHash]);
}

/** Outside-window completions can invalidate identity but never contribute metrics. */
function consistentAttempt(input: SelectionInput, start: ReviewPilotStartRecord) {
  const end =
    input.completions.get(start.executionId) ?? input.outsideCompletions.get(start.executionId);
  return !end || sameParticipant(start, end);
}

/** A positive early check admits a failed preparation, never a successful comparison. */
function attemptedPrimary(
  start: ReviewPilotStartRecord,
  input: SelectionInput,
  eligible: ReadonlyMap<string, string>,
  frozen: ReviewPilotFrozenRecord | undefined,
) {
  const id = start.requestedPrimaryExecutionId;
  const primary = id && input.starts.get(id);
  const end = input.completions.get(start.executionId);
  if (
    !id ||
    !primary ||
    !eligible.has(id) ||
    !sameOwner(primary, start) ||
    !eligibleAdditional(start)
  )
    return;
  if (!consistentAttempt(input, start)) return;
  if (!end && !frozen) return id;
  if (!end)
    return frozen?.primaryExecutionId === id &&
      changeKey(start, frozen.evidence) === eligible.get(id)
      ? id
      : undefined;
  if (end.linkStatus !== "ok") return;
  if (end.primaryExecutionId === undefined && end.status !== "completed" && !end.tasks.length)
    return id;
  if (end.primaryExecutionId === id && changeKey(start, end.evidence) === eligible.get(id))
    return id;
}

function completed(review: ReviewPilotJoinedReview | undefined): review is ReviewPilotJoinedReview {
  return (
    !!review &&
    review.completion.status === "completed" &&
    review.completion.tasks.length > 0 &&
    review.completion.tasks.every((task) => task.status === "completed")
  );
}

function assessmentGap(review: ReviewPilotJoinedReview) {
  if (review.completion.tasks.some((task) => task.criteriaCoverage !== "complete"))
    return "incompleteCoverage";
  const assessed = review.findings.filter((f) => f.assessment).length;
  if (review.completion.tasks.some((task) => !task.findings) || assessed !== review.findings.length)
    return assessed ? "partialAssessments" : "missingAssessments";
  return "assessed";
}

function attemptStatus(end: ReviewPilotCompletionRecord) {
  return end.status === "completed" ? end.tasks[0]?.status : end.status;
}

function countAttempts(
  input: SelectionInput,
  eligible: ReadonlyMap<string, string>,
  history: ReturnType<typeof selectionHistory>,
) {
  const additional = {
    attempts: 0,
    pendingLink: 0,
    missingCompletion: 0,
    unknownSessionStart: 0,
    incompleteCoverage: 0,
    missingAssessments: 0,
    partialAssessments: 0,
    started: 0,
    completed: 0,
    assessed: 0,
    failed: 0,
    timeout: 0,
    canceled: 0,
  };
  function observeAttempt(review: ReviewPilotJoinedReview | undefined, frozen: boolean) {
    if (!review) {
      if (!frozen) additional.pendingLink++;
      additional.unknownSessionStart++;
      additional.missingCompletion++;
      return;
    }
    const end = review.completion;
    if (end.reviewerSessionStarted === true) additional.started++;
    else if (end.reviewerSessionStarted === undefined) additional.unknownSessionStart++;
    const status = attemptStatus(end);
    if (!status) return;
    additional[status]++;
    if (!completed(review)) return;
    const assessment = assessmentGap(review);
    additional[assessment]++;
    return assessment;
  }
  const completedChanges = new Set<string>();
  const assessedChanges = new Set<string>();
  const attempted = new Map<string, ReviewPilotStartRecord[]>();
  const reviews = new Map(input.joinedReviews.map((review) => [review.executionId, review]));
  let unpaired = 0;
  for (const [id, start] of input.starts) {
    if (start.role !== "additional") continue;
    const primary = attemptedPrimary(start, input, eligible, history.frozen.get(id));
    const review = reviews.get(id);
    if (!primary || !history.linked.has(id)) {
      unpaired++;
      continue;
    }
    const attempts = attempted.get(primary) ?? [];
    attempts.push(start);
    attempted.set(primary, attempts);
    additional.attempts++;
    const assessment = observeAttempt(review, history.frozen.has(id));
    if (!assessment) continue;
    const anchor = reviews.get(primary);
    const key = eligible.get(primary);
    if (!key || !completed(anchor)) continue;
    completedChanges.add(key);
    if (assessment === "assessed" && assessmentGap(anchor) === "assessed") assessedChanges.add(key);
  }
  return {
    additional,
    attempted,
    unpaired,
    completed: completedChanges.size,
    assessed: assessedChanges.size,
  };
}

function decisions(
  starts: SelectionInput["starts"],
  eligible: ReadonlyMap<string, string>,
  attempted: ReadonlyMap<string, ReviewPilotStartRecord[]>,
) {
  const primaries = { eligible: eligible.size, selected: 0, skipped: 0, unknownSelection: 0 };
  const selected = new Set<string>();
  for (const [id, key] of eligible) {
    const slots = starts.get(id)?.selectedSlots;
    const valid =
      Array.isArray(slots) &&
      slots.every((slot) => Number.isInteger(slot) && slot > 0) &&
      new Set(slots).size === slots.length;
    if (attempted.has(id) || (valid && slots.length > 0)) {
      primaries.selected++;
      selected.add(key);
    } else if (valid) primaries.skipped++;
    else primaries.unknownSelection++;
  }
  return { primaries, selected };
}

/** Delivery does not require a paired primary. Exclude old records rather than inferring a miss. */
function summarizeReminders(completions: SelectionInput["completions"]) {
  const remaining: number[] = [];
  const withoutDelivery = { completed: 0, timeout: 0, canceled: 0, failed: 0 };
  let submitted = 0;
  let summaries = 0;
  let singleCharacter = 0;
  for (const end of completions.values()) {
    const timing = end.submissionReminder;
    if (end.role !== "additional" || !timing || !end.reviewerSessionStarted) continue;
    const status = attemptStatus(end);
    if (timing.remainingMs !== null) {
      remaining.push(timing.remainingMs);
      if (status === "completed") submitted++;
    } else if (status) withoutDelivery[status]++;
    if (timing.singleCharacterSummary !== undefined) {
      summaries++;
      singleCharacter += Number(timing.singleCharacterSummary);
    }
  }
  return {
    delivered: remaining.length,
    withoutDelivery,
    submittedAfterDelivery: rate(submitted, remaining.length),
    remaining: timingSummary(remaining),
    singleCharacterSummaries: rate(singleCharacter, summaries),
  };
}

/** Group changes only for the denominator. Decisions and launches belong to individual executions. */
export function summarizeSelection(input: SelectionInput) {
  const { starts, completions } = input;
  const excluded = {
    workingTree: 0,
    stateOnly: 0,
    followUp: 0,
    verification: 0,
    unknown: 0,
    unpaired: 0,
  };
  const eligible = new Map<string, string>();
  const history = selectionHistory(input);
  for (const [id, start] of starts) {
    if (start.role === "additional") continue;
    switch (start.role === "primary" && start.workload) {
      case "working-tree":
        excluded.workingTree++;
        break;
      case "state-only":
        excluded.stateOnly++;
        break;
      case "follow-up":
        excluded.followUp++;
        break;
      case "verification":
        excluded.verification++;
        break;
      case "committed-change": {
        const key = changeKey(
          start,
          completions.get(id)?.evidence ?? history.frozen.get(id)?.evidence,
        );
        if (key && eligiblePrimary(start) && consistentAttempt(input, start)) eligible.set(id, key);
        else excluded.unknown++;
        break;
      }
      default:
        excluded.unknown++;
    }
  }
  for (const id of completions.keys()) if (!starts.has(id)) excluded.unknown++;
  const { additional, attempted, unpaired, completed, assessed } = countAttempts(
    input,
    eligible,
    history,
  );
  excluded.unpaired = unpaired;
  const { primaries, selected } = decisions(starts, eligible, attempted);
  return {
    reminders: summarizeReminders(completions),
    comparisons: summarizeCauses(input, attempted, eligible, history.outside),
    changes: {
      eligible: new Set(eligible.values()).size,
      selected: selected.size,
      completed,
      assessed,
    },
    primaries,
    excluded,
    additional,
  };
}
