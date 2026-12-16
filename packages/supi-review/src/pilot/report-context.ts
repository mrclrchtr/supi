import type { ReviewPilotCompletionRecord, ReviewPilotTaskObservation } from "./records.ts";
import type { ReviewPilotComparisonContext } from "./report-types.ts";

/** Mutable comparison context accumulated for report totals and one comparison group. */
export interface ContextAccumulator {
  reviews: Set<string>;
  requestedThinkingLevels: Map<string, number>;
  projects: Map<string, number>;
  deliveries: Map<string, number>;
  changeSizes: { reviews: number; files: number; additions: number; deletions: number };
  assessingModels: Map<string, number>;
}

function increment(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function sortedCounts(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

/** Create zeroed comparison context accumulators. */
export function emptyContext(): ContextAccumulator {
  return {
    reviews: new Set(),
    requestedThinkingLevels: new Map(),
    projects: new Map(),
    deliveries: new Map(),
    changeSizes: { reviews: 0, files: 0, additions: 0, deletions: 0 },
    assessingModels: new Map(),
  };
}

function recordCompletionContext(
  context: ContextAccumulator,
  completion: ReviewPilotCompletionRecord,
): void {
  if (context.reviews.has(completion.executionId)) return;
  context.reviews.add(completion.executionId);
  increment(context.projects, completion.projectKey);
  increment(context.deliveries, completion.delivery);
  if (!completion.changeSize) return;
  context.changeSizes.reviews++;
  context.changeSizes.files += completion.changeSize.files;
  context.changeSizes.additions += completion.changeSize.additions;
  context.changeSizes.deletions += completion.changeSize.deletions;
}

/** Add one task's requested level and its owning Review's once-counted context. */
export function addTaskContext(
  context: ContextAccumulator,
  completion: ReviewPilotCompletionRecord,
  task: ReviewPilotTaskObservation,
): void {
  increment(context.requestedThinkingLevels, task.requestedThinkingLevel);
  recordCompletionContext(context, completion);
}

/** Count one effective assessment's assessing Agent model, or `unknown` when unrecorded. */
export function addAssessingModel(
  context: ContextAccumulator,
  assessingModelId: string | undefined,
): void {
  increment(context.assessingModels, assessingModelId ?? "unknown");
}

/** Convert accumulated comparison context into the report's context shape. */
export function comparisonContext(context: ContextAccumulator): ReviewPilotComparisonContext {
  return {
    requestedThinkingLevels: sortedCounts(context.requestedThinkingLevels),
    projects: sortedCounts(context.projects),
    deliveries: sortedCounts(context.deliveries),
    changeSizes: { ...context.changeSizes },
    assessingModels: sortedCounts(context.assessingModels),
  };
}
