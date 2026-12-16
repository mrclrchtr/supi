import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Model, ModelThinkingLevel, Provider } from "@earendil-works/pi-ai";
import type { AgentRunProviderAuthority } from "@mrclrchtr/supi-agent-runtime/api";
import { afterEach } from "vitest";
import {
  REVIEW_FEEDBACK_ENTRY_TYPE,
  type ReviewFeedbackRecord,
  type ReviewFindingAssessment,
} from "../../src/feedback/records.ts";
import {
  REVIEW_PILOT_ENTRY_TYPE,
  type ReviewPilotCompletionRecord,
  type ReviewPilotRecord,
  type ReviewPilotRecoveryObservation,
  type ReviewPilotStartRecord,
  type ReviewPilotTaskObservation,
} from "../../src/pilot/records.ts";
import type { ReviewThinkingLevel } from "../../src/thinking.ts";
import { normalizeReviewSubmission } from "../../src/tool/review_run/submission.ts";
import type { ReviewMode, ReviewModelSelection } from "../../src/types.ts";

/** Reviewer startup includes Git snapshot preparation, which can exceed one second under load. */
export const reviewerStartup = { timeout: 5_000 };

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

/** Write arbitrary session entries to one saved-session JSONL fixture under a sessions root. */
export function writeSessionEntries(
  sessionsDir: string,
  relativePath: string,
  entries: readonly unknown[],
): string {
  const file = join(sessionsDir, relativePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, entries.map((entry) => JSON.stringify(entry)).join("\n"));
  return file;
}

/** Register an `afterEach` cleanup and return a factory for temporary test directories. */
export function temporaryDirectories(): (prefix: string) => string {
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  return (prefix) => {
    const directory = mkdtempSync(join(tmpdir(), prefix));
    directories.push(directory);
    return directory;
  };
}

/** Zeroed Finding Assessment metrics for report fixture expectations. */
export const zeroAssessmentMetrics = {
  reported: 0,
  confirmed: 0,
  refuted: 0,
  uncertain: 0,
  unverified: 0,
  missing: 0,
  coverage: { numerator: 0, denominator: 0, rate: null },
  decisiveCoverage: { numerator: 0, denominator: 0, rate: null },
  confirmationRate: { numerator: 0, denominator: 0, rate: null },
};

/** Zeroed usefulness metrics for report fixture expectations. */
export const zeroUsefulnessMetrics = {
  hits: 0,
  reviews: 0,
  perReviewYield: { numerator: 0, denominator: 0, rate: null },
};

/** Zeroed excluded-Review counts for report fixture expectations. */
export const zeroExcludedReviews = {
  missingCompletion: 0,
  incompleteResults: 0,
  unassessed: 0,
  partiallyAssessed: 0,
  unknownUsefulness: 0,
};

/** One synthetic finding specification for pilot report fixtures. */
export type PilotFindingSpec = {
  blocksAcceptance?: boolean;
  impact?: "low" | "medium" | "high";
  effort?: "small" | "medium" | "large";
  confidence?: number;
};

/** Completed pilot task observation with valid finding data derived from its fixture spec. */
export function pilotTaskObservation(spec: {
  taskId: string;
  profile: string | null;
  mode?: ReviewMode;
  findings?: readonly PilotFindingSpec[];
  criteriaCoverage?: "complete" | "incomplete";
  modelId?: string;
  requestedThinkingLevel?: ReviewThinkingLevel;
  effectiveThinkingLevel?: ModelThinkingLevel;
  recovery?: ReviewPilotRecoveryObservation;
}): ReviewPilotTaskObservation {
  const findings = (spec.findings ?? []).map((finding, position) => ({
    position,
    blocksAcceptance: finding.blocksAcceptance ?? false,
    impact: finding.impact ?? "low",
    effort: finding.effort ?? "small",
    confidence: finding.confidence ?? 0.8,
  }));
  const criteriaCoverage = spec.criteriaCoverage ?? "complete";
  const normalized = normalizeReviewSubmission({
    summary: `Reviewed ${spec.taskId}.`,
    findings: findings.map((finding) => ({
      title: `Finding ${finding.position}`,
      description: `Finding ${finding.position} description.`,
      blocksAcceptance: finding.blocksAcceptance,
      impact: finding.impact,
      effort: finding.effort,
      confidence: finding.confidence,
    })),
    criteriaCoverage:
      criteriaCoverage === "incomplete"
        ? { status: "incomplete", reason: "Criteria detail is missing." }
        : { status: "complete" },
  });
  return {
    taskId: spec.taskId,
    mode: spec.mode ?? "change",
    profile: spec.profile,
    status: "completed",
    durationMs: 1_000,
    modelId: spec.modelId ?? "test/model",
    requestedThinkingLevel: spec.requestedThinkingLevel ?? "max",
    effectiveThinkingLevel: spec.effectiveThinkingLevel ?? "high",
    verdict: normalized.verdict,
    criteriaCoverage,
    findingCounts: normalized.findingCounts,
    findings,
    ...(spec.recovery ? { recovery: spec.recovery } : {}),
  };
}

/** Saved start and completion records for one synthetic Review with fixture defaults. */
export function pilotReviewRecords(options: {
  executionId: string;
  startedAt: string;
  durationMs?: number;
  projectKey?: string;
  delivery?: "foreground" | "background";
  changeSize?: { files: number; additions: number; deletions: number };
  reviewer?: {
    modelId?: string;
    requestedThinkingLevel?: ReviewThinkingLevel;
    effectiveThinkingLevel?: ModelThinkingLevel;
  };
  tasks: readonly ReviewPilotTaskObservation[];
}): [ReviewPilotStartRecord, ReviewPilotCompletionRecord] {
  return savedReviewRecords({
    executionId: options.executionId,
    startedAt: options.startedAt,
    durationMs: options.durationMs ?? 5_000,
    ...(options.projectKey ? { projectKey: options.projectKey } : {}),
    ...(options.delivery ? { delivery: options.delivery } : {}),
    ...(options.changeSize ? { changeSize: options.changeSize } : {}),
    reviewer: {
      modelId: options.reviewer?.modelId ?? "test/model",
      requestedThinkingLevel: options.reviewer?.requestedThinkingLevel ?? "max",
      effectiveThinkingLevel: options.reviewer?.effectiveThinkingLevel ?? "high",
    },
    tasks: options.tasks,
  });
}

/** One synthetic Finding Assessment fixture. */
export function findingAssessment(
  taskId: string,
  findingPosition: number,
  correctness: ReviewFindingAssessment["correctness"],
  relevance: ReviewFindingAssessment["relevance"],
): ReviewFindingAssessment {
  return { taskId, findingPosition, correctness, relevance };
}

/** Add one duplicate link to a synthetic Finding Assessment fixture. */
export function withDuplicateOf(
  finding: ReviewFindingAssessment,
  duplicateOf: NonNullable<ReviewFindingAssessment["duplicateOf"]>,
): ReviewFindingAssessment {
  return { ...finding, duplicateOf };
}

/** One synthetic persisted feedback record fixture. */
export function reviewFeedbackRecord(
  executionId: string,
  recordedAt: string,
  assessments: readonly ReviewFindingAssessment[],
  assessingModelId?: string,
): ReviewFeedbackRecord {
  return {
    version: 1,
    kind: "review-feedback",
    executionId,
    recordedAt,
    ...(assessingModelId ? { assessingModelId } : {}),
    assessments: [...assessments],
  };
}

let feedbackEntryId = 0;

/** Custom session entry fixture for one persisted feedback record. */
export function feedbackEntry(
  record: ReviewFeedbackRecord,
  options: { id?: string; parentId?: string | null } = {},
): unknown {
  return {
    type: "custom",
    id: options.id ?? `feedback-${++feedbackEntryId}`,
    parentId: options.parentId ?? null,
    timestamp: record.recordedAt,
    customType: REVIEW_FEEDBACK_ENTRY_TYPE,
    data: record,
  };
}

/** One tree-linked session entry fixture for a pilot or feedback record. */
export function pilotHistoryEntry(
  record: ReviewPilotStartRecord | ReviewPilotCompletionRecord | ReviewFeedbackRecord,
  id: string,
  parentId: string | null,
): unknown {
  if (record.kind === "review-feedback") return feedbackEntry(record, { id, parentId });
  return { ...(pilotEntry(record) as Record<string, unknown>), id, parentId };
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
