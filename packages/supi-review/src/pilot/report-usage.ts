import type { ReviewPilotCompletionRecord, ReviewPilotTaskObservation } from "./records.ts";

const fields = [
  "input",
  "output",
  "cacheRead",
  "cacheWrite",
  "totalTokens",
  "tokensWithoutCacheReads",
  "cost",
] as const;
type Field = (typeof fields)[number];

/** One delivered task's accounting, already inclusive of recovery. */
export type TaskUsage = Record<Field, number | null> & {
  providerConfirmed: boolean;
  pricedAttempts: number;
  rejectedPrice: boolean;
};

/** Execution ID then task ID. Never retain the message, findings or nested attempts. */
export type ReviewUsageIndex = Map<string, Map<string, TaskUsage>>;

/** Totals cover observed values only; no observations is distinct from measured zero. */
export type ReviewUsageSummary = Record<
  Field,
  { observed: number; missing: number; total: number | null }
>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tokens(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function observedPrice(cost: unknown): number | null {
  if (!record(cost) || (typeof cost.unpricedItems === "number" && cost.unpricedItems > 0))
    return null;
  const price = cost.total;
  return typeof price === "number" &&
    Number.isFinite(price) &&
    (price > 0 || (price === 0 && cost.totalFromProvider === true))
    ? price
    : null;
}

function recoveryPrice(attempts: readonly unknown[]): number | null {
  let subtotal = 0;
  for (const attempt of attempts) {
    if (!record(attempt)) return null;
    if (attempt.outcome === "model-switch-failed" && attempt.usage === undefined) continue;
    if (!record(attempt.usage)) return null;
    const price = observedPrice(attempt.usage.cost);
    if (price === null) return null;
    subtotal += price;
  }
  return subtotal;
}

/** Recovery is included in the aggregate. Its residual must also price the original inspection. */
function priceEvidence(usage: Record<string, unknown>, recovery: unknown) {
  const cost = observedPrice(usage.cost);
  const rejected = { cost: null, providerConfirmed: false, pricedAttempts: 0, rejectedPrice: true };
  const providerConfirmed =
    cost !== null && record(usage.cost) && usage.cost.totalFromProvider === true;
  if (cost === null && record(usage.cost) && usage.cost.total !== undefined) return rejected;
  const attempts = record(recovery) ? recovery.attempts : undefined;
  const noAttempt =
    record(recovery) &&
    (recovery.status === "not-started" || recovery.status === "interrupted") &&
    recovery.pendingModelId === undefined &&
    Array.isArray(attempts) &&
    attempts.length === 0;
  if (providerConfirmed || recovery === undefined || noAttempt)
    return { cost, providerConfirmed, pricedAttempts: 0, rejectedPrice: false };
  if (record(recovery) && recovery.pendingModelId !== undefined) return rejected;
  if (!Array.isArray(attempts) || !attempts.length || cost === null) return rejected;
  const subtotal = recoveryPrice(attempts);
  if (subtotal === null) return rejected;
  if (cost - subtotal <= Number.EPSILON * cost) return rejected;
  return { cost, providerConfirmed, pricedAttempts: attempts.length, rejectedPrice: false };
}

function taskUsage(usage: Record<string, unknown>, recovery: unknown): TaskUsage {
  const totalTokens = tokens(usage.totalTokens);
  const cacheRead = tokens(usage.cacheRead);
  return {
    input: tokens(usage.input),
    output: tokens(usage.output),
    cacheRead,
    cacheWrite: tokens(usage.cacheWrite),
    totalTokens,
    tokensWithoutCacheReads:
      totalTokens !== null && cacheRead !== null && totalTokens >= cacheRead
        ? totalTokens - cacheRead
        : null,
    ...priceEvidence(usage, recovery),
  };
}

function addResult(tasks: Map<string, TaskUsage>, result: unknown): void {
  if (!record(result) || typeof result.taskId !== "string" || !record(result.usage)) return;
  const sample = taskUsage(result.usage, result.submissionRecovery);
  const previous = tasks.get(result.taskId);
  if (previous) {
    for (const field of fields) previous[field] ??= sample[field];
    previous.providerConfirmed ||= sample.providerConfirmed;
    previous.pricedAttempts = Math.max(previous.pricedAttempts, sample.pricedAttempts);
    previous.rejectedPrice ||= sample.rejectedPrice;
    if (previous.rejectedPrice) previous.cost = null;
  } else {
    tasks.set(result.taskId, sample);
  }
}

/** Partial and complete collections repeat the same settled results. Index them, never sum deliveries. */
export function collectReviewUsage(index: ReviewUsageIndex, entry: unknown): void {
  if (!record(entry) || entry.type !== "message" || !record(entry.message)) return;
  const { role, toolName, details } = entry.message;
  if (
    role !== "toolResult" ||
    (toolName !== "review_run" && toolName !== "agent_result") ||
    !record(details) ||
    details.kind !== "review-batch"
  )
    return;
  const { executionId, results } = details;
  if (typeof executionId !== "string" || !Array.isArray(results)) return;
  const tasks = index.get(executionId) ?? new Map<string, TaskUsage>();
  for (const result of results) addResult(tasks, result);
  index.set(executionId, tasks);
}

/** Use identical recovery and missing-price rules in task and marginal cost cohorts. */
export function observedTaskUsage(
  usage: ReviewUsageIndex,
  completion: ReviewPilotCompletionRecord,
  task: ReviewPilotTaskObservation,
) {
  const sample = usage.get(completion.executionId)?.get(task.taskId);
  // Only a provider-confirmed aggregate can cover turns without itemized prices.
  const attempts = task.recovery?.attempts.filter(
    (attempt) => attempt.kind !== "fresh-inspection" || attempt.outcome !== "model-switch-failed",
  );
  const incomplete =
    attempts && !sample?.providerConfirmed && attempts.length !== sample?.pricedAttempts;
  return sample && incomplete ? { ...sample, cost: null } : sample;
}

/** Pass one sample per measured task in the cohort, including undefined for absent deliveries. */
export function summarizeUsage(samples: readonly (TaskUsage | undefined)[]): ReviewUsageSummary {
  const summary = {} as ReviewUsageSummary;
  for (const field of fields) {
    let observed = 0;
    let total = 0;
    for (const sample of samples) {
      const value = sample?.[field];
      if (value == null) continue;
      observed++;
      total += value;
    }
    summary[field] = {
      observed,
      missing: samples.length - observed,
      total: observed ? total : null,
    };
  }
  return summary;
}
