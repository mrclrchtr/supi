import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Model, Provider } from "@earendil-works/pi-ai";
import type { AgentRunProviderAuthority } from "@mrclrchtr/supi-agent-runtime/api";
import {
  REVIEW_PILOT_ENTRY_TYPE,
  type ReviewPilotCompletionRecord,
  type ReviewPilotRecord,
  type ReviewPilotStartRecord,
  type ReviewPilotTaskObservation,
} from "../../src/pilot/records.ts";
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

/** Custom session entry fixture for one typed pilot record. */
export function pilotEntry(record: ReviewPilotRecord): unknown {
  return {
    type: "custom",
    id: `${record.kind}-${record.executionId}`,
    parentId: null,
    timestamp: record.kind === "review-start" ? record.startedAt : record.settledAt,
    customType: REVIEW_PILOT_ENTRY_TYPE,
    data: record,
  };
}

/** Write typed pilot records to one saved-session JSONL fixture. */
export function writePilotSessionFile(
  directory: string,
  records: readonly ReviewPilotRecord[],
): string {
  const file = join(directory, "session.jsonl");
  writeFileSync(file, records.map((record) => JSON.stringify(pilotEntry(record))).join("\n"));
  return file;
}

/** Saved start and completion records for one Review fixture. */
export function savedReviewRecords(options: {
  executionId: string;
  projectKey?: string;
  startedAt: string;
  durationMs: number;
  delivery?: ReviewPilotCompletionRecord["delivery"];
  status?: ReviewPilotCompletionRecord["status"];
  changeSize?: ReviewPilotCompletionRecord["changeSize"];
  reviewer: ReviewPilotCompletionRecord["reviewer"];
  tasks: readonly ReviewPilotTaskObservation[];
}): [ReviewPilotStartRecord, ReviewPilotCompletionRecord] {
  const delivery = options.delivery ?? "foreground";
  const projectKey = options.projectKey ?? "project";
  return [
    {
      version: 1,
      kind: "review-start",
      executionId: options.executionId,
      startedAt: options.startedAt,
      delivery,
      projectKey,
      reviewer: {
        modelId: options.reviewer.modelId,
        requestedThinkingLevel: options.reviewer.requestedThinkingLevel,
      },
      tasks: options.tasks.map((task) => ({
        taskId: task.taskId,
        mode: task.mode,
        profile: task.profile,
      })),
    },
    {
      version: 1,
      kind: "review-completion",
      executionId: options.executionId,
      startedAt: options.startedAt,
      settledAt: new Date(Date.parse(options.startedAt) + options.durationMs).toISOString(),
      durationMs: options.durationMs,
      delivery,
      projectKey,
      status: options.status ?? "completed",
      ...(options.changeSize ? { changeSize: options.changeSize } : {}),
      reviewer: {
        modelId: options.reviewer.modelId,
        requestedThinkingLevel: options.reviewer.requestedThinkingLevel,
        ...(options.reviewer.effectiveThinkingLevel === undefined
          ? {}
          : { effectiveThinkingLevel: options.reviewer.effectiveThinkingLevel }),
      },
      tasks: [...options.tasks],
    },
  ];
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

/** Fallback Reviewer model fixture on another provider without reasoning support. */
export const fallbackReviewerModel: ReviewModelSelection = {
  canonicalId: "other/fallback",
  provider: "other",
  id: "fallback",
  model: {
    id: "fallback",
    name: "Fallback",
    provider: "other",
    api: "openai-completions",
    baseUrl: "https://unused.example",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 100_000,
    maxTokens: 4_000,
  } satisfies Model<"openai-completions">,
  label: "Fallback",
  description: "other/fallback",
  isCurrent: false,
};

/**
 * Provider authority for real workflow tests that replace the Reviewer Session SDK boundary.
 * Only the providers of the given models are available; other model switches fail closed.
 */
export function reviewerProviderAuthority(
  models: readonly Model<"openai-completions">[],
): AgentRunProviderAuthority {
  const providers = new Map<string, Provider>();
  for (const model of models) {
    if (providers.has(model.provider)) continue;
    const providerModels = models.filter((entry) => entry.provider === model.provider);
    providers.set(model.provider, {
      id: model.provider,
      name: model.provider,
      auth: { apiKey: { name: "Test", resolve: async () => ({ auth: { apiKey: "test" } }) } },
      getModels: () => providerModels,
      stream: () => {
        throw new Error("Controlled Reviewer Sessions do not stream.");
      },
      streamSimple: () => {
        throw new Error("Controlled Reviewer Sessions do not stream.");
      },
    } as unknown as Provider);
  }
  return {
    getProvider: (providerId) => providers.get(providerId),
    getProviderAuth: async (providerId) =>
      providers.has(providerId) ? { auth: { apiKey: "test" } } : undefined,
  };
}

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
