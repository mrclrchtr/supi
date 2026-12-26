import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import type { ReviewProfileSummary } from "../../profile-catalogue.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";
import { parseSources } from "../../review-profile.ts";
import { normalizeReviewScope } from "../../review-scope.ts";
import { normalizeReviewTarget, reviewTargetEndpoints } from "../../target/input.ts";
import type { ReviewInput, ReviewScope, ReviewTargetSpec, ReviewTask } from "../../types.ts";
import type { ReviewTaskContinuation } from "./checkpoint-types.ts";
import {
  batchVerificationSchema,
  isFollowUpTask,
  isVerificationTask,
  selectedBatchVerification,
  verifyTaskSchema,
} from "./follow-up-selector.ts";
import { resumeTaskSchema, selectedResume } from "./resume-selector.ts";
import { reviewInputSchemaFor, secondOpinionsSchema } from "./schemas.ts";
import { scopePathsSchema, targetSchema } from "./target-schema.ts";

/** Object-rooted provider-compatible schema for caller-defined Review execution. */
export function runReviewSchemaFor(profiles: readonly ReviewProfileSummary[]) {
  return Type.Object(
    {
      target: Type.Optional(targetSchema),
      paths: Type.Optional(scopePathsSchema),
      secondOpinions: Type.Optional(secondOpinionsSchema),
      selectedSlots: Type.Optional(
        Type.Array(Type.Integer({ minimum: 1 }), {
          uniqueItems: true,
          description:
            "Pilot: record intended slots on a fresh committed primary change ([] deliberately skips, omitted unknown). Does not launch them.",
        }),
      ),
      primaryExecutionId: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: 128,
          description:
            "With additionalReviewer only: link to the measured primary Review ID for the same committed change.",
        }),
      ),
      additionalReviewer: Type.Optional(
        Type.Integer({
          minimum: 1,
          description:
            "Configured second opinion by slot. Separate background call with exact committed from/to SHAs and one fresh inline change task. Never required for the main verdict.",
        }),
      ),
      mode: Type.Optional(
        Type.Enum(["background", "foreground"], {
          type: "string",
          description: "foreground waits and returns the report.",
        }),
      ),
      ...reviewInputSchemaFor(profiles).properties,
    },
    { additionalProperties: false },
  );
}

export const runReviewSchema = runReviewSchemaFor([]);

/** Whether `review_run` waits for the report or returns a Background Review handle. */
export type ReviewRunMode = "background" | "foreground";

interface RawRunReviewInput extends ReviewInput {
  secondOpinions?: Static<typeof secondOpinionsSchema>;
  selectedSlots?: number[];
  additionalReviewer?: number;
  primaryExecutionId?: string;
  target?: ReviewTargetSpec;
  paths?: string[];
  mode?: ReviewRunMode;
}

export interface FollowUpTaskSelection {
  readonly kind: "follow-up";
  readonly conversationId: string;
}

interface VerificationTaskSelection {
  readonly expected?: { taskId: string; checkpointId: string };
  readonly kind: "verification";
  readonly verification: NonNullable<ReviewTaskContinuation["verification"]>;
  readonly conversationId: string;
}

export interface FreshTaskSelection {
  readonly kind: "fresh";
  readonly task: ReviewTask;
}

export type RunReviewTaskSelection =
  | FreshTaskSelection
  | FollowUpTaskSelection
  | VerificationTaskSelection;

/** Validated Review request before branch-dependent task selection resolution. */
export interface ParsedRunReviewInput {
  readonly resumeId?: string;
  readonly batchVerification?: Static<typeof batchVerificationSchema>["verify"];
  readonly target: ReviewTargetSpec;
  readonly scope: ReviewScope;
  readonly scopeProvided: boolean;
  readonly mode?: ReviewRunMode;
  readonly secondOpinions?: { slots: readonly number[]; task: ReviewTask };
  readonly selectedSlots?: readonly number[];
  readonly additionalReviewer?: number;
  readonly primaryExecutionId?: string;
  readonly sharedContext?: string;
  readonly sharedContextProvided: boolean;
  readonly tasks: readonly RunReviewTaskSelection[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oldTargetError(target: unknown): Error | undefined {
  if (!isRecord(target)) return undefined;
  const oldTarget = [
    "from",
    "to",
    "includeUncommittedChanges",
    "comparison",
    "commit",
    "currentState",
    "kind",
  ].some((key) => key in target);
  return oldTarget
    ? new Error("Review Target must select a workingTree or committed target object.")
    : undefined;
}

function targetShapeError(target: unknown): Error | undefined {
  if (target === undefined) return undefined;
  try {
    normalizeReviewTarget(target as ReviewTargetSpec);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error : new Error("Invalid Review Target.");
  }
}

function pathsInsideTargetError(target: unknown): Error | undefined {
  if (!isRecord(target)) return undefined;
  return "paths" in target
    ? new Error("Review paths must be a top-level argument, not part of the Review Target.")
    : undefined;
}

interface TaskItemSchema {
  readonly properties?: Record<string, unknown>;
  readonly description?: unknown;
  readonly anyOf?: readonly TaskItemSchema[];
}

function freshTaskSchema(schema: typeof runReviewSchema): TaskItemSchema | undefined {
  const item = schema.properties.tasks.items as unknown as TaskItemSchema;
  return item.anyOf?.find((candidate) => candidate.properties && "mode" in candidate.properties);
}

function taskProfileSchema(schema: typeof runReviewSchema): TSchema | undefined {
  return freshTaskSchema(schema)?.properties?.profile as TSchema | undefined;
}

function unavailableProfileError(id: unknown, schema: typeof runReviewSchema) {
  const task = freshTaskSchema(schema);
  if (!task?.properties?.profile && typeof task?.description === "string")
    return new Error(task.description);
  return new Error(
    `Review profile ${JSON.stringify(id)} unavailable. Check /trust, the manifest and the ${REVIEW_LIMITS.profileCount}-profile limit. Run /reload after changes or use inline instructions.`,
  );
}

function taskInputError(tasks: unknown, schema: typeof runReviewSchema): Error | undefined {
  if (!Array.isArray(tasks)) return undefined;
  for (const task of tasks) {
    if (!isRecord(task)) continue;
    const error = singleTaskInputError(task, schema);
    if (error) return error;
  }
  return undefined;
}

function singleTaskInputError(
  task: Record<string, unknown>,
  schema: typeof runReviewSchema,
): Error | undefined {
  if ("resume" in task)
    return Value.Check(resumeTaskSchema, task)
      ? undefined
      : new Error("Use resume alone with a resumeId.");
  if ("findingScope" in task) {
    return new Error("Review task findingScope is removed; set mode to change or state.");
  }
  if ("criteriaOnly" in task || "scope" in task) {
    return new Error("Review task Finding Scope is removed; set mode to change or state.");
  }
  if (isVerificationTask(task)) {
    return Value.Check(verifyTaskSchema, task) || Value.Check(batchVerificationSchema, task)
      ? undefined
      : new Error(
          "Use verify alone with a conversationId or a followUpId and optional dispositions.",
        );
  }
  const isFollowUp = isFollowUpTask(task);
  if (!("mode" in task) && !isFollowUp) {
    return new Error("Review task mode is required: change or state.");
  }
  const profile = taskProfileSchema(schema);
  if (
    !isFollowUp &&
    "profile" in task &&
    task.profile !== undefined &&
    (!profile || !Value.Check(profile, task.profile))
  ) {
    return unavailableProfileError(task.profile, schema);
  }
  return undefined;
}

function invalidInputError(input: unknown, schema: typeof runReviewSchema): Error {
  if (!isRecord(input)) return new Error("Invalid review execution input.");
  if ("direct" in input) return new Error("Review input must not use the removed direct wrapper.");
  if (
    ["prepared", "plan", "planId", "draftDecision", "planning", "preparation", "prepare"].some(
      (field) => field in input,
    )
  ) {
    return new Error("Review input must not use removed Prepared Review fields.");
  }
  if ("findingScope" in input) {
    return new Error("Review input must not use removed Finding Scope fields.");
  }
  if ("mode" in input && input.mode !== "background" && input.mode !== "foreground") {
    return new Error(
      "review_run mode must be background or foreground; set Review Mode on each task.",
    );
  }
  return (
    oldTargetError(input.target) ??
    pathsInsideTargetError(input.target) ??
    targetShapeError(input.target) ??
    taskInputError(input.tasks, schema) ??
    new Error("Invalid review execution input.")
  );
}

function visibleConversationId(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Review conversationId must contain visible text.");
  }
  return value.trim();
}

function parseTaskSelection(task: Record<string, unknown>): RunReviewTaskSelection {
  if (isVerificationTask(task) && Value.Check(verifyTaskSchema, task)) {
    const { conversationId, ...verification } = task.verify;
    return {
      kind: "verification",
      conversationId: visibleConversationId(conversationId),
      verification,
    };
  }
  if (!isFollowUpTask(task)) {
    if (!("mode" in task) || task.mode === undefined) {
      throw new Error("Review task mode is required: change or state.");
    }
    const fresh = task as unknown as ReviewTask;
    return {
      kind: "fresh",
      task: fresh.sources ? { ...fresh, sources: parseSources(fresh.sources, "task") } : fresh,
    };
  }
  const continueInput = isRecord(task.continue) ? task.continue : undefined;
  if (typeof continueInput?.conversationId !== "string") {
    throw new Error("Review Follow-up continue selector is invalid.");
  }
  return { kind: "follow-up", conversationId: visibleConversationId(continueInput.conversationId) };
}

function validateWorkload(
  parsed: RawRunReviewInput,
  normalizedTarget: ReviewTargetSpec,
  tasks: RunReviewTaskSelection[],
) {
  const fresh = tasks.every((task) => task.kind === "fresh");
  const change = tasks.some((task) => task.kind === "fresh" && task.task.mode === "change");
  if (
    parsed.selectedSlots &&
    (parsed.additionalReviewer !== undefined || !normalizedTarget.committed || !fresh || !change)
  ) {
    throw new Error("selectedSlots requires a fresh committed primary change.");
  }
  if (fresh) {
    const endpoints = reviewTargetEndpoints(normalizedTarget);
    if (!change && endpoints.from !== undefined) {
      throw new Error("Review Targets for all-state tasks must not set from.");
    }
    if (endpoints.kind === "committed" && change && endpoints.from === undefined) {
      throw new Error("A committed change Review Target requires an explicit from endpoint.");
    }
  }
}

function parseSecondOpinions(
  parsed: RawRunReviewInput,
  tasks: RunReviewTaskSelection[],
): ParsedRunReviewInput["secondOpinions"] {
  const group = parsed.secondOpinions;
  if (
    group &&
    (parsed.selectedSlots ||
      parsed.additionalReviewer !== undefined ||
      parsed.primaryExecutionId !== undefined ||
      parsed.mode === "foreground" ||
      !tasks.length ||
      tasks.some((t) => t.kind !== "fresh" || t.task.mode !== "change"))
  ) {
    throw new Error(
      "secondOpinions requires fresh background change tasks without selectedSlots, additionalReviewer or primaryExecutionId.",
    );
  }
  if (!group) return;
  return {
    slots: group.slots,
    task: {
      id: "review",
      mode: "change",
      instructions: group.instructions,
      ...(group.sources && { sources: parseSources(group.sources, "task") }),
    },
  };
}

/** Validate and narrow one caller-defined Review request after provider-level JSON parsing. */
export function parseRunReviewToolInput(
  input: unknown,
  schema: typeof runReviewSchema = runReviewSchema,
): ParsedRunReviewInput {
  if (!Value.Check(schema, input)) throw invalidInputError(input, schema);
  if (!isRecord(input)) throw new Error("Invalid review execution input.");
  const parsed = input as RawRunReviewInput;
  const rawTasks = Array.isArray(parsed.tasks) ? (parsed.tasks as unknown[]) : [];
  const resumeId = selectedResume(input, rawTasks);
  const batchVerification = selectedBatchVerification(input, rawTasks);
  const tasks =
    resumeId || batchVerification
      ? []
      : rawTasks.flatMap((task) => (isRecord(task) ? [parseTaskSelection(task)] : []));
  const group = parseSecondOpinions(parsed, tasks);
  const normalizedTarget = normalizeReviewTarget(parsed.target);
  if (!batchVerification) validateWorkload(parsed, normalizedTarget, tasks);
  const scopeProvided = parsed.paths !== undefined;
  const scope = normalizeReviewScope(parsed.paths ? { paths: parsed.paths } : undefined);
  return {
    ...(resumeId && { resumeId }),
    ...(batchVerification && { batchVerification }),
    target: normalizedTarget,
    scope,
    scopeProvided,
    ...(parsed.mode ? { mode: parsed.mode } : {}),
    secondOpinions: group,
    selectedSlots: group?.slots ?? parsed.selectedSlots,
    additionalReviewer: parsed.additionalReviewer,
    primaryExecutionId: parsed.primaryExecutionId,
    ...(parsed.sharedContext !== undefined ? { sharedContext: parsed.sharedContext } : {}),
    sharedContextProvided: parsed.sharedContext !== undefined,
    tasks,
  };
}
