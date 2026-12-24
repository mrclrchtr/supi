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
export type TaskUsage = Record<Field, number | null>;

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

function taskUsage(usage: Record<string, unknown>): TaskUsage {
  const totalTokens = tokens(usage.totalTokens);
  const cacheRead = tokens(usage.cacheRead);
  const cost = record(usage.cost) ? usage.cost : undefined;
  const price = cost?.total;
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
    cost:
      typeof price === "number" &&
      Number.isFinite(price) &&
      (price > 0 || (price === 0 && cost?.totalFromProvider === true))
        ? price
        : null,
  };
}

function addResult(tasks: Map<string, TaskUsage>, result: unknown): void {
  if (!record(result) || typeof result.taskId !== "string" || !record(result.usage)) return;
  const sample = taskUsage(result.usage);
  const previous = tasks.get(result.taskId);
  if (previous) {
    for (const field of fields) previous[field] ??= sample[field];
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
