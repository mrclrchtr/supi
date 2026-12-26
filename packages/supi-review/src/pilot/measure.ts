import { randomUUID } from "node:crypto";
import { normalizeReviewInput } from "../review-input.ts";
import type { PiSessionBoundary } from "../session-boundary.ts";
import {
  clampReviewThinkingLevel,
  REVIEWER_DEFAULT_THINKING_LEVEL,
  type ReviewThinkingLevel,
} from "../thinking.ts";
import type {
  DiffStats,
  ReviewInput,
  ReviewModelSelection,
  ReviewSnapshot,
  ReviewTargetSpec,
  ReviewTaskResult,
} from "../types.ts";
import {
  type PilotLinkStatus,
  REVIEW_PILOT_RECORD_VERSION,
  type ReviewPilotCompletionRecord,
  type ReviewPilotDelivery,
  type ReviewPilotRecoveryObservation,
  type ReviewPilotStartRecord,
  type ReviewPilotTaskObservation,
} from "./records.ts";
import * as session from "./session.ts";
import { observeSecondOpinion } from "./submission-reminder.ts";

/** Internal opt-in measurement collaborators for one Review. */
export interface ReviewPilotOptions {
  /** Session-bound durable sink; ownership and persistence failures are isolated. */
  readonly session: PiSessionBoundary;
  /** Declared intent, independent of subsequent launches. */
  readonly selectedSlots?: readonly number[];
  /** Clock for persisted timestamps and elapsed durations; defaults to Date.now. */
  readonly now?: () => number;
  /** Delivery mode; defaults to foreground until background measurement opts in. */
  readonly delivery?: ReviewPilotDelivery;
  /** Recheck at every write; missing means available, throws fail closed. */
  readonly available?: () => boolean;
}

/** Inputs needed to start measuring one Review. */
export interface ReviewPilotInput {
  readonly cwd: string;
  readonly target?: ReviewTargetSpec;
  readonly continuation?: {
    readonly resume?: unknown;
    readonly tasks: ReadonlyMap<string, { readonly verification?: unknown }>;
  };
  readonly secondOpinion?: { readonly slot: number; readonly primaryExecutionId?: string };
  readonly review: ReviewInput;
  /** A rejected launch can identify the configured model without a resolved provider. */
  readonly reviewerModel: Pick<ReviewModelSelection, "canonicalId"> &
    Partial<Pick<ReviewModelSelection, "model">>;
  /** Resolved primary models by task ID when a Review uses multiple selections. */
  readonly taskModels?: ReadonlyMap<string, ReviewModelSelection>;
  readonly reviewerThinkingLevel?: ReviewThinkingLevel;
}

/** Outcome of measuring a Review settlement. */
export interface ReviewPilotSettlement {
  readonly snapshot: ReviewSnapshot;
  readonly results: readonly ReviewTaskResult[];
}

/** In-memory measurement of one Review, carried across preparation and execution. */
export interface ReviewPilotRun {
  /** Stable identity shared by the persisted records and the Review result. */
  readonly executionId: string;
  /** Check an explicit comparison before resolving the target or running bootstrap. */
  checkPrimary(): PilotLinkStatus;
  /** Attach verified frozen evidence to an eligible start before reviewer fan-out. */
  freeze(snapshot: ReviewSnapshot): PilotLinkStatus;
  /** Record successful creation of an additional Reviewer Session. */
  reviewerSessionStarted(timeoutMs?: number): void;
  /** Record insertion into the conversation, relative to prompt start. */
  reminderDelivered(elapsedMs: number): void;
  /** Record one Review Task's execution start. */
  taskStarted(taskId: string): void;
  /** Record one Review Task's execution end. */
  taskSettled(taskId: string): void;
  /** Retain one observed terminal task result and its pilot-only recovery provenance. */
  taskObserved(result: ReviewTaskResult, recovery?: ReviewPilotRecoveryObservation): void;
  /** Persist the single completion observation after task execution produced results. */
  settleReview(settlement: ReviewPilotSettlement): void;
  /** Persist a completion for a Review that ended before task execution. */
  settleBeforeTaskExecution(status: "failed" | "canceled"): void;
  /** Persist an interrupted completion with observed terminal tasks and execution metadata. */
  settleInterrupted(status: "failed" | "canceled"): void;
}

function taskObservation(
  task: ReviewInput["tasks"][number],
  result: ReviewTaskResult,
  elapsed: number | undefined,
  recovery?: ReviewPilotRecoveryObservation,
): ReviewPilotTaskObservation {
  return {
    taskId: task.id,
    mode: task.mode,
    profile: task.profile ?? null,
    status: result.status,
    ...(elapsed === undefined ? {} : { durationMs: elapsed }),
    modelId: result.modelId,
    requestedThinkingLevel: result.requestedThinkingLevel,
    effectiveThinkingLevel: result.effectiveThinkingLevel,
    ...(result.status === "completed"
      ? {
          ...(result.assessment === "verification"
            ? { verificationOutcome: result.outcome }
            : { verdict: result.verdict }),
          criteriaCoverage: result.criteriaCoverage.status,
          findingCounts: {
            ...result.findingCounts,
            byImpact: { ...result.findingCounts.byImpact },
          },
          findings: result.findings.map((finding, position) => ({
            position,
            blocksAcceptance: finding.blocksAcceptance,
            impact: finding.impact,
            effort: finding.effort,
            confidence: finding.confidence,
          })),
        }
      : {}),
    ...(result.status === "failed" ? { failureCode: result.failureCode } : {}),
    ...(recovery ? { recovery } : {}),
  };
}

function completedDuration(startedAt: number, settledAt: number): number {
  return Math.max(0, settledAt - startedAt);
}

function isCancellationError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/**
 * Run one Review preparation with opt-in pilot measurement. Preparation failures settle the start
 * observation as failed or canceled and rethrow the original error unchanged.
 */
export async function prepareReviewWithPilot<TOutcome extends { kind: string }>(
  options: ReviewPilotOptions | undefined,
  input: ReviewPilotInput,
  prepare: (pilot?: ReviewPilotRun) => Promise<TOutcome>,
): Promise<TOutcome> {
  const pilot = options ? beginReviewPilot(options, input) : undefined;
  try {
    const outcome = await prepare(pilot);
    if (outcome.kind !== "prepared") pilot?.settleBeforeTaskExecution("failed");
    return outcome;
  } catch (error) {
    pilot?.settleBeforeTaskExecution(isCancellationError(error) ? "canceled" : "failed");
    throw error;
  }
}

/** Run one Review Task operation within its measured execution interval. */
export async function measurePilotTask<T>(
  pilot: ReviewPilotRun | undefined,
  taskId: string,
  run: () => Promise<T>,
): Promise<T> {
  if (!pilot) return run();
  pilot.taskStarted(taskId);
  try {
    return await run();
  } finally {
    pilot.taskSettled(taskId);
  }
}

/**
 * Run the task fan-out of a prepared Review. An unexpected execution error settles an interrupted
 * completion with observed terminal tasks before the original error continues to the caller.
 */
export async function executeMeasuredReviewTasks<T>(
  pilot: ReviewPilotRun | undefined,
  execute: () => Promise<T>,
): Promise<T> {
  try {
    return await execute();
  } catch (error) {
    pilot?.settleInterrupted(isCancellationError(error) ? "canceled" : "failed");
    throw error;
  }
}

/**
 * Begin opt-in measurement for one Review. Invalid Review input or an unavailable session returns
 * undefined. Only explicit comparison requests require a measured run.
 */
export function beginReviewPilot(
  options: ReviewPilotOptions,
  input: ReviewPilotInput,
): ReviewPilotRun | undefined {
  if (!session.pilotAvailable(options)) return undefined;
  let review: ReviewInput;
  try {
    review = normalizeReviewInput(input.review);
  } catch {
    return undefined;
  }
  try {
    return createPilotRun(options, input, review);
  } catch {
    return undefined;
  }
}

/** Write the start immediately. Only a successful freeze can add evidence to the completion. */
function pilotStart(
  options: ReviewPilotOptions,
  input: ReviewPilotInput,
  startRecord: ReviewPilotStartRecord,
) {
  const start = session.startReviewPilotRecord(options.session, startRecord);
  if (!start) return undefined;
  const link: Pick<ReviewPilotCompletionRecord, "linkStatus"> = {};
  function checked(status: PilotLinkStatus) {
    if (startRecord.requestedPrimaryExecutionId !== undefined) link.linkStatus = status;
    return status;
  }
  let frozen: Pick<ReviewPilotCompletionRecord, "evidence" | "primaryExecutionId"> | undefined;
  return {
    checkPrimary() {
      const target = input.target?.committed;
      return checked(start.checkPrimary(target?.from, target?.to));
    },
    freeze(snapshot: ReviewSnapshot): PilotLinkStatus {
      if (
        !startRecord.role ||
        !input.target?.committed ||
        (input.continuation && !(input.continuation.resume && input.secondOpinion)) ||
        !startRecord.tasks.some((task) => task.mode === "change")
      )
        return "ok";
      const { fromCommit, toCommit, includeUncommittedChanges } = snapshot.target;
      if (!fromCommit || includeUncommittedChanges || !session.pilotAvailable(options))
        return checked("unavailable");
      const evidence = { fromCommit, toCommit, diffHash: snapshot.diffHash };
      const linkStatus = start.freeze(evidence);
      if (linkStatus === "ok")
        frozen = { evidence, primaryExecutionId: input.secondOpinion?.primaryExecutionId };
      return checked(linkStatus);
    },
    complete(completion: ReviewPilotCompletionRecord) {
      start.complete({ ...completion, ...link, ...frozen });
    },
  };
}

function createPilotRun(
  options: ReviewPilotOptions,
  input: ReviewPilotInput,
  review: ReviewInput,
): ReviewPilotRun | undefined {
  const now = options.now ?? Date.now;
  const startedAtMs = now();
  const delivery = options.delivery ?? "foreground";
  const requestedThinkingLevel = input.reviewerThinkingLevel ?? REVIEWER_DEFAULT_THINKING_LEVEL;
  const effectiveThinkingLevel =
    input.reviewerModel.model &&
    clampReviewThinkingLevel(input.reviewerModel.model, requestedThinkingLevel);
  const executionId = randomUUID();
  const projectKey = session.localProjectKey(input.cwd);
  const startedAt = new Date(startedAtMs).toISOString();
  // In mixed Reviews the batch identity describes only the first reviewer. Retain each
  // task's original selection even if a fresh inspection later changes its resulting model.
  const startingModel = (taskId: string) => {
    const model = input.taskModels?.get(taskId);
    return model ? { startingModelId: model.canonicalId } : {};
  };
  const startRecord: ReviewPilotStartRecord = {
    ...session.pilotParticipant(options, input),
    version: REVIEW_PILOT_RECORD_VERSION,
    kind: "review-start",
    executionId,
    startedAt,
    delivery,
    projectKey,
    reviewer: {
      modelId: input.reviewerModel.canonicalId,
      requestedThinkingLevel,
    },
    tasks: review.tasks.map((task) => ({
      taskId: task.id,
      ...startingModel(task.id),
      mode: task.mode,
      profile: task.profile ?? null,
    })),
  };
  const start = pilotStart(options, input, startRecord);
  if (!start) return undefined;

  const taskStarts = new Map<string, number>();
  const taskEnds = new Map<string, number>();
  const observedResults = new Map<string, ReviewTaskResult>();
  const observedRecoveries = new Map<string, ReviewPilotRecoveryObservation>();
  let settled = false;
  const opinion = observeSecondOpinion();

  const buildTaskObservations = (
    results: readonly ReviewTaskResult[],
  ): ReviewPilotTaskObservation[] => {
    const resultById = new Map(results.map((result) => [result.taskId, result]));
    return review.tasks.flatMap((task) => {
      const result = resultById.get(task.id);
      if (!result) return [];
      const started = taskStarts.get(task.id);
      const ended = taskEnds.get(task.id);
      const elapsed =
        started === undefined || ended === undefined
          ? undefined
          : completedDuration(started, ended);
      return [
        {
          ...taskObservation(task, result, elapsed, observedRecoveries.get(task.id)),
          ...startingModel(task.id),
        },
      ];
    });
  };

  const finish = (
    status: ReviewPilotCompletionRecord["status"],
    tasks: ReviewPilotTaskObservation[],
    settlement: { executed: boolean; changeSize?: DiffStats },
  ) => {
    if (settled) return;
    settled = true;
    try {
      if (!session.pilotAvailable(options)) return;
      const settledAtMs = now();
      const completion: ReviewPilotCompletionRecord = {
        ...startRecord,
        ...(startRecord.role === "additional" && opinion.snapshot(observedResults)),
        kind: "review-completion",
        settledAt: new Date(settledAtMs).toISOString(),
        durationMs: completedDuration(startedAtMs, settledAtMs),
        status,
        ...(settlement.changeSize ? { changeSize: settlement.changeSize } : {}),
        reviewer: {
          ...startRecord.reviewer,
          ...(settlement.executed ? { effectiveThinkingLevel } : {}),
        },
        tasks,
      };
      start.complete(completion);
    } catch {
      // Measurement failures leave the start as a visible gap and never affect the Review.
    }
  };

  return {
    executionId,
    checkPrimary: start.checkPrimary,
    reviewerSessionStarted: opinion.reviewerSessionStarted,
    reminderDelivered: opinion.reminderDelivered,
    freeze: start.freeze,
    taskStarted: (taskId) => {
      try {
        if (!taskStarts.has(taskId)) taskStarts.set(taskId, now());
      } catch {
        // Measurement failures never block Review execution.
      }
    },
    taskSettled: (taskId) => {
      try {
        if (!taskEnds.has(taskId)) taskEnds.set(taskId, now());
      } catch {
        // Measurement failures never block Review execution.
      }
    },
    taskObserved: (result, recovery) => {
      try {
        observedResults.set(result.taskId, result);
        if (recovery) observedRecoveries.set(result.taskId, recovery);
      } catch {
        // Measurement failures never block Review execution.
      }
    },
    settleReview: ({ snapshot, results }) => {
      try {
        const tasks = buildTaskObservations(results);
        const changeSize = review.tasks.some((task) => task.mode === "change")
          ? snapshot.stats
          : undefined;
        finish("completed", tasks, { executed: true, ...(changeSize ? { changeSize } : {}) });
      } catch {
        // Measurement failures leave the start as a visible gap and never affect the Review.
      }
    },
    settleBeforeTaskExecution: (status) => {
      finish(status, [], { executed: false });
    },
    settleInterrupted: (status) => {
      try {
        finish(status, buildTaskObservations([...observedResults.values()]), {
          executed: taskStarts.size > 0,
        });
      } catch {
        // Measurement failures leave the start as a visible gap and never affect the Review.
      }
    },
  };
}
