import type { ReviewPilotStartRecord } from "./records.ts";
import { compareText, taskComparisonKey } from "./report-aggregate.ts";
import {
  addFindingAssessment,
  emptyAssessmentMetrics,
  finalizeAssessmentMetrics,
  type ReviewPilotJoinedReview,
} from "./report-assessments.ts";
import {
  observedTaskUsage,
  type ReviewUsageIndex,
  summarizeUsage,
  type TaskUsage,
} from "./report-usage.ts";

/** Within a slot, any confirmed blocker makes the cause blocking, including on retry. */
function addCauses(
  pair: Pair,
  review: ReviewPilotJoinedReview,
  baseline: ReturnType<typeof reported>,
) {
  for (const { causeKey, assessment, taskId, findingPosition } of review.findings) {
    if (!causeKey || baseline.has(causeKey)) continue;
    pair.reported.add(causeKey);
    if (assessment?.correctness !== "confirmed" || pair.causes.get(causeKey)) continue;
    const task = review.completion.tasks.find((item) => item.taskId === taskId);
    pair.causes.set(causeKey, !!task?.findings?.[findingPosition]?.blocksAcceptance);
  }
}

function reported(review: ReviewPilotJoinedReview) {
  return new Set(review.findings.map(({ causeKey }) => causeKey));
}

function cohort() {
  return {
    samples: 0,
    additional: 0,
    additionalBlocking: 0,
    usage: [] as (TaskUsage | undefined)[],
  };
}

function totals({ samples, additional, additionalBlocking, usage }: ReturnType<typeof cohort>) {
  const { cost } = summarizeUsage(usage);
  return {
    samples,
    additional: samples ? additional : null,
    additionalBlocking: samples ? additionalBlocking : null,
    cost,
    costPerAdditional:
      additional && !cost.missing && cost.total !== null ? cost.total / additional : null,
  };
}

function reviewerCohort() {
  return {
    ...cohort(),
    assessments: emptyAssessmentMetrics(),
    excludedUsage: [] as (TaskUsage | undefined)[],
    exclusiveSamples: 0,
    exclusive: 0,
    exclusiveBlocking: 0,
  };
}

/** No effective model settings are known for attempts that never ran. */
function taskKeys(start: ReviewPilotStartRecord, review?: ReviewPilotJoinedReview) {
  return start.tasks.map(({ taskId, startingModelId, profile, mode }) => {
    const task = review?.completion.tasks.find((item) => item.taskId === taskId);
    return task
      ? taskComparisonKey(task, start)
      : {
          role: start.role,
          modelId: startingModelId ?? start.reviewer.modelId,
          effectiveThinkingLevel: null,
          profile,
          mode,
          recovery: null,
        };
  });
}

interface Reviewer {
  cohortKey: {
    slot: ReviewPilotStartRecord["slot"];
    primaryTeam: ReturnType<typeof taskKeys>;
    participatingSlots: number[];
  } & ReturnType<typeof taskKeys>[number];
  counts: ReturnType<typeof reviewerCohort>;
}

function reviewerTotals({ cohortKey, counts }: Reviewer) {
  return {
    ...cohortKey,
    ...totals(counts),
    assessments: finalizeAssessmentMetrics(counts.assessments),
    excludedPairs: counts.excludedUsage.length,
    excludedCost: summarizeUsage(counts.excludedUsage).cost,
    exclusiveSamples: counts.exclusiveSamples,
    exclusive: counts.exclusiveSamples ? counts.exclusive : null,
    exclusiveBlocking: counts.exclusiveSamples ? counts.exclusiveBlocking : null,
  };
}

interface ComparisonInput {
  usage?: ReviewUsageIndex;
  joinedReviews: readonly ReviewPilotJoinedReview[];
  starts: ReadonlyMap<string, ReviewPilotStartRecord>;
  branches: ReadonlyMap<string, ReadonlySet<number>>;
}

function decisive(
  review: ReviewPilotJoinedReview | undefined,
  start: ReviewPilotStartRecord,
): review is ReviewPilotJoinedReview {
  return (
    !!review &&
    review.completion.status === "completed" &&
    review.completion.tasks.length === start.tasks.length &&
    start.tasks.every(({ taskId, profile, mode }) =>
      review.completion.tasks.some(
        (task) =>
          task.taskId === taskId &&
          task.profile === profile &&
          task.mode === mode &&
          task.status === "completed" &&
          task.criteriaCoverage === "complete" &&
          task.findings,
      ),
    ) &&
    review.findings.every(
      ({ assessment, causeKey }) =>
        causeKey &&
        (assessment?.correctness === "confirmed" || assessment?.correctness === "refuted"),
    )
  );
}

interface Pair {
  slot: ReviewPilotStartRecord["slot"];
  counts: ReturnType<typeof reviewerCohort>;
  causes: Map<string, boolean>;
  reported: ReturnType<typeof reported>;
  usage: (TaskUsage | undefined)[];
}

function attemptUsage(
  usage: ReviewUsageIndex | undefined,
  attempt: ReviewPilotStartRecord,
  review?: ReviewPilotJoinedReview,
) {
  if (!usage) return;
  const task = review?.completion.tasks[0];
  return review && task
    ? observedTaskUsage(usage, review.completion, task)
    : usage.get(attempt.executionId)?.get(attempt.tasks[0].taskId);
}

/** A retry can replace a failed launch, not an unassessed or pending report. */
function failedAttempt(review?: ReviewPilotJoinedReview) {
  const end = review?.completion;
  if (!end) return false;
  const status = end.status === "completed" ? end.tasks[0]?.status : end.status;
  return status === "failed" || status === "timeout" || status === "canceled";
}

function comparablePairs(
  start: ReviewPilotStartRecord,
  attempts: ReviewPilotStartRecord[],
  witnesses: number[],
  {
    branches,
    usage,
    reviews,
    reviewers,
  }: ComparisonInput & {
    reviews: ReadonlyMap<string, ReviewPilotJoinedReview>;
    reviewers: Map<string, Reviewer>;
  },
) {
  const primary = reviews.get(start.executionId);
  const primaryTeam = taskKeys(start, primary);
  const baseline = decisive(primary, start) ? reported(primary) : undefined;
  const participatingSlots = [
    ...new Set(attempts.flatMap(({ slot }) => (slot ? [slot] : []))),
  ].sort((a, b) => a - b);
  const pairs = new Map<string, Pair>();
  let common = witnesses;
  let excluded = 0;
  let unresolved = false;
  for (const attempt of attempts) {
    const review = reviews.get(attempt.executionId);
    const key = {
      slot: attempt.slot,
      ...taskKeys(attempt, review)[0],
      primaryTeam,
      participatingSlots,
    };
    const identity = JSON.stringify(key);
    const reviewer = reviewers.get(identity) ?? { cohortKey: key, counts: reviewerCohort() };
    reviewers.set(identity, reviewer);
    const { counts } = reviewer;
    for (const finding of review?.findings ?? [])
      addFindingAssessment(counts.assessments, finding.assessment);
    const paths = branches.get(attempt.executionId);
    const sample = attemptUsage(usage, attempt, review);
    if (!baseline || !decisive(review, attempt) || !witnesses.some((path) => paths?.has(path))) {
      counts.excludedUsage.push(sample);
      excluded++;
      if (!failedAttempt(review)) unresolved = true;
      continue;
    }
    common = common.filter((path) => paths?.has(path));
    const pair: Pair = pairs.get(identity) ?? {
      slot: attempt.slot,
      counts,
      causes: new Map(),
      reported: new Set(),
      usage: [],
    };
    addCauses(pair, review, baseline);
    pair.usage.push(sample);
    pairs.set(identity, pair);
  }
  const comparable = [...pairs.values()];
  const covered = new Set(comparable.map(({ slot }) => slot));
  return {
    pairs: comparable,
    excluded,
    complete: !unresolved && common.length > 0 && covered.size === participatingSlots.length,
  };
}

function addPairs(pairs: Pair[], groups: ReturnType<typeof cohort>, complete: boolean) {
  const union = new Set<string>();
  const blocking = new Set<string>();
  for (const pair of pairs) {
    const { counts, causes, usage } = pair;
    counts.usage.push(...usage);
    counts.samples++;
    counts.additional += causes.size;
    if (complete) {
      counts.exclusiveSamples++;
      groups.usage.push(...usage);
    }
    for (const [key, blocks] of causes) {
      union.add(key);
      if (blocks) {
        blocking.add(key);
        counts.additionalBlocking++;
      }
      if (!complete || pairs.some((other) => other.slot !== pair.slot && other.reported.has(key)))
        continue;
      counts.exclusive++;
      counts.exclusiveBlocking += Number(blocks);
    }
  }
  if (!complete) return;
  groups.samples++;
  groups.additional += union.size;
  groups.additionalBlocking += blocking.size;
}

function absentSelections(start: ReviewPilotStartRecord, attempts: ReviewPilotStartRecord[]) {
  if (!Array.isArray(start.selectedSlots)) return 0;
  const missing = new Set(start.selectedSlots);
  for (const attempt of attempts) missing.delete(attempt.slot);
  return missing.size;
}

/** Compare executions, not patches. Group totals are unions, never sums of reviewer credits. */
export function summarizeCauses(
  input: ComparisonInput,
  attempted: ReadonlyMap<string, ReviewPilotStartRecord[]>,
  eligible: ReadonlyMap<string, string>,
  outside: ReadonlySet<string>,
) {
  const { joinedReviews, starts, branches } = input;
  const reviews = new Map(joinedReviews.map((review) => [review.executionId, review]));
  const groups = { ...cohort(), incomplete: 0 };
  let excludedPairs = 0;
  let absentSlots = 0;
  const reviewers = new Map<string, Reviewer>();
  for (const id of eligible.keys()) {
    const start = starts.get(id);
    if (!start) continue;
    const attempts = attempted.get(id) ?? [];
    const absent = absentSelections(start, attempts);
    absentSlots += absent;
    if (!attempts.length && !absent) continue;
    const witnesses = [...(branches.get(id) ?? [])];
    const result = comparablePairs(start, attempts, witnesses, { ...input, reviews, reviewers });
    excludedPairs += result.excluded;
    const complete = !absent && !outside.has(id) && result.complete;
    if (!complete) groups.incomplete++;
    addPairs(result.pairs, groups, complete);
  }
  return {
    groups: { ...totals(groups), incomplete: groups.incomplete },
    excludedPairs,
    absentSlots,
    reviewers: [...reviewers]
      .sort(([left], [right]) => compareText(left, right))
      .map(([, reviewer]) => reviewerTotals(reviewer)),
  };
}
