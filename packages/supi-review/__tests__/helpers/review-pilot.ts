import type { Model } from "@earendil-works/pi-ai";
import { REVIEW_PILOT_ENTRY_TYPE, type ReviewPilotRecord } from "../../src/pilot/records.ts";
import type { ReviewModelSelection } from "../../src/types.ts";

/** Pilot records persisted in session branch or entry lists, in order. */
export function pilotRecords(entries: readonly unknown[]): ReviewPilotRecord[] {
  return entries.flatMap((entry) => {
    const candidate = entry as { type?: unknown; customType?: unknown; data?: unknown };
    return candidate.type === "custom" && candidate.customType === REVIEW_PILOT_ENTRY_TYPE
      ? [candidate.data as ReviewPilotRecord]
      : [];
  });
}

/** Let queued task settlement continuations run before advancing a controlled clock. */
export function flushTasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Reviewer model fixture with reasoning enabled for Review pilot tests. */
export const reviewerModel: ReviewModelSelection = {
  canonicalId: "test/reviewer",
  provider: "test",
  id: "reviewer",
  model: {
    id: "reviewer",
    name: "Reviewer",
    provider: "test",
    api: "openai-completions",
    baseUrl: "https://unused.example",
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 100_000,
    maxTokens: 4_000,
  } satisfies Model<"openai-completions">,
  label: "Reviewer",
  description: "test/reviewer",
  isCurrent: false,
};

/** Successful Reviewer Session result for one Review Task in pilot tests. */
export function completedRunResult(
  taskId: string,
  options: {
    summary?: string;
    findings?: Array<Record<string, unknown>>;
    criteriaCoverage?: { status: "complete" } | { status: "incomplete"; reason: string };
  } = {},
) {
  return {
    kind: "success",
    modelId: reviewerModel.canonicalId,
    requestedThinkingLevel: "max",
    effectiveThinkingLevel: "high",
    reviewerExtensionSetStatus: "active",
    value: {
      summary: options.summary ?? `Reviewed ${taskId}.`,
      findings: options.findings ?? [],
      criteriaCoverage: options.criteriaCoverage ?? { status: "complete" },
    },
  };
}
