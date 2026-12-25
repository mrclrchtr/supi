import { type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import type { ReviewProfileSummary } from "../../profile-catalogue.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";
import { parseSources } from "../../review-profile.ts";
import { normalizeReviewScope } from "../../review-scope.ts";
import { normalizeReviewTarget, reviewTargetEndpoints } from "../../target/input.ts";
import type { ReviewInput, ReviewScope, ReviewTargetSpec, ReviewTask } from "../../types.ts";
import type { ReviewTaskContinuation } from "./checkpoint-types.ts";
import { resumeTaskSchema, selectedResume } from "./resume-selector.ts";
import { reviewInputSchemaFor, verifyTaskSchema } from "./schemas.ts";

function endpointSchema() {
  return Type.String({
    maxLength: 512,
    pattern: "^\\S+$",
  });
}

const scopePathsSchema = Type.Array(
  Type.String({
    maxLength: REVIEW_LIMITS.reviewScopePathCharacters,
    pattern: "\\S",
    description: "Repository-relative path in the frozen after state; a leading @ is literal.",
  }),
  {
    minItems: 1,
    maxItems: REVIEW_LIMITS.reviewScopePathsPerTarget,
    description:
      "Advisory focus for all tasks; it does not limit inspection, changed-path evidence, or findings.",
  },
);

const workingTreeTargetSchema = Type.Object(
  {
    from: Type.Optional(endpointSchema()),
  },
  {
    additionalProperties: false,
    description:
      "Freeze the current filesystem, including staged, unstaged, and non-ignored untracked files; from selects the before commit.",
  },
);

const committedTargetSchema = Type.Object(
  {
    from: Type.Optional(endpointSchema()),
    to: Type.Optional(endpointSchema()),
  },
  {
    additionalProperties: false,
    description:
      "Freeze committed state; from and to select before and after commits. The to endpoint defaults to HEAD. Change tasks require from and cannot use a root commit as to.",
  },
);

const targetDescription =
  "Omit for the current filesystem, or select workingTree or committed. Endpoints are commits, not ranges. from is compared two-dot: for branch work pass the merge base, not the base branch tip. A Review Follow-up keeps the original change before commit; a different base needs a fresh review. All-state batches omit from.";

const targetSchema = Type.Object(
  {
    workingTree: Type.Optional(workingTreeTargetSchema),
    committed: Type.Optional(committedTargetSchema),
  },
  {
    maxProperties: 1,
    additionalProperties: false,
    description: targetDescription,
  },
);

/** Object-rooted provider-compatible schema for caller-defined Review execution. */
export function runReviewSchemaFor(profiles: readonly ReviewProfileSummary[]) {
  return Type.Object(
    {
      target: Type.Optional(targetSchema),
      paths: Type.Optional(scopePathsSchema),
      selectedSlots: Type.Optional(
        Type.Array(Type.Integer({ minimum: 1, maximum: 2 }), {
          maxItems: 2,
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
          maximum: 2,
          description:
            "Optional configured second opinion (1 or 2). Separate background call with exact committed from/to SHAs and one fresh inline change task. Never required for the main verdict.",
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
  readonly target: ReviewTargetSpec;
  readonly scope: ReviewScope;
  readonly scopeProvided: boolean;
  readonly mode?: ReviewRunMode;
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

/** Recognize a continuation selector even before task validation is complete. */
export function isFollowUpTask(task: Record<string, unknown>): boolean {
  return Object.hasOwn(task, "continue") && task.continue !== undefined && task.continue !== null;
}

/** Recognize a verification selector even while its arguments are streaming. */
export function isVerificationTask(task: Record<string, unknown>): boolean {
  return Object.hasOwn(task, "verify") && task.verify !== undefined && task.verify !== null;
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
    return Value.Check(verifyTaskSchema, task)
      ? undefined
      : new Error("Use verify alone with a conversationId and optional dispositions.");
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

function normalizeTarget(target: ReviewTargetSpec | undefined): ReviewTargetSpec {
  return normalizeReviewTarget(target);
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
  const tasks = resumeId
    ? []
    : rawTasks.flatMap((task) => (isRecord(task) ? [parseTaskSelection(task)] : []));
  const normalizedTarget = normalizeTarget(parsed.target);
  validateWorkload(parsed, normalizedTarget, tasks);
  const scopeProvided = parsed.paths !== undefined;
  const scope = normalizeReviewScope(parsed.paths ? { paths: parsed.paths } : undefined);
  return {
    ...(resumeId && { resumeId }),
    target: normalizedTarget,
    scope,
    scopeProvided,
    ...(parsed.mode ? { mode: parsed.mode } : {}),
    selectedSlots: parsed.selectedSlots,
    additionalReviewer: parsed.additionalReviewer,
    primaryExecutionId: parsed.primaryExecutionId,
    ...(parsed.sharedContext !== undefined ? { sharedContext: parsed.sharedContext } : {}),
    sharedContextProvided: parsed.sharedContext !== undefined,
    tasks,
  };
}
