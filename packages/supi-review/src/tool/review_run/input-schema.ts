import { Type } from "typebox";
import { Value } from "typebox/value";
import type { ReviewProfileSummary } from "../../profile-catalogue.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";
import { normalizeReviewScope } from "../../review-scope.ts";
import { normalizeReviewTarget, reviewTargetEndpoints } from "../../target/input.ts";
import type { ReviewInput, ReviewScope, ReviewTargetSpec } from "../../types.ts";
import { reviewInputSchemaFor } from "./schemas.ts";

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
    description: "Repository-relative path in the frozen after state; a leading @ is accepted.",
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

const targetSchema = Type.Object(
  {
    workingTree: Type.Optional(workingTreeTargetSchema),
    committed: Type.Optional(committedTargetSchema),
  },
  {
    maxProperties: 1,
    additionalProperties: false,
    description:
      "Omit for the current filesystem, or select workingTree or committed. Endpoints are commits, not ranges. from is compared two-dot: for branch work pass the merge base, not the base branch tip. All-state batches omit from.",
  },
);

/** Object-rooted provider-compatible schema for caller-defined Review execution. */
export function runReviewSchemaFor(profiles: readonly ReviewProfileSummary[]) {
  return Type.Object(
    {
      target: Type.Optional(targetSchema),
      paths: Type.Optional(scopePathsSchema),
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
  target?: ReviewTargetSpec;
  paths?: string[];
  mode?: ReviewRunMode;
}

export interface RunReviewToolInput {
  target: ReviewTargetSpec;
  scope: ReviewScope;
  review: ReviewInput;
  /** Requested mode; omitted means background in TUI and RPC mode, foreground otherwise. */
  mode?: ReviewRunMode;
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

function unavailableProfileError(id: unknown, schema: typeof runReviewSchema) {
  const task = schema.properties.tasks.items;
  if (!task.properties.profile && "description" in task && typeof task.description === "string")
    return new Error(task.description);
  return new Error(
    `Review profile ${JSON.stringify(id)} unavailable. Check /trust, the manifest and the ${REVIEW_LIMITS.profileCount}-profile limit. Run /reload after changes or use inline instructions.`,
  );
}

function taskInputError(tasks: unknown, schema: typeof runReviewSchema): Error | undefined {
  if (!Array.isArray(tasks)) return undefined;
  for (const task of tasks) {
    if (!isRecord(task)) continue;
    if ("findingScope" in task) {
      return new Error("Review task findingScope is removed; set mode to change or state.");
    }
    if ("criteriaOnly" in task || "scope" in task) {
      return new Error("Review task Finding Scope is removed; set mode to change or state.");
    }
    if (!("mode" in task)) return new Error("Review task mode is required: change or state.");
    const profile = schema.properties.tasks.items.properties.profile;
    if ("profile" in task && (!profile || !Value.Check(profile, task.profile))) {
      return unavailableProfileError(task.profile, schema);
    }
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

/** Validate and narrow a caller-defined Review request after provider-level JSON parsing. */
export function parseRunReviewToolInput(
  input: unknown,
  schema = runReviewSchema,
): RunReviewToolInput {
  if (!Value.Check(schema, input)) throw invalidInputError(input, schema);
  const parsed = input as RawRunReviewInput;
  const { target, paths, mode, ...review } = parsed;
  const normalizedTarget = normalizeTarget(target);
  const scope = normalizeReviewScope(paths ? { paths } : undefined);
  const endpoints = reviewTargetEndpoints(normalizedTarget);
  const change = review.tasks.some((task) => task.mode === "change");
  if (!change && endpoints.from !== undefined) {
    throw new Error("Review Targets for all-state tasks must not set from.");
  }
  if (endpoints.kind === "committed" && change && endpoints.from === undefined) {
    throw new Error("A committed change Review Target requires an explicit from endpoint.");
  }
  return { target: normalizedTarget, scope, review, ...(mode ? { mode } : {}) };
}
