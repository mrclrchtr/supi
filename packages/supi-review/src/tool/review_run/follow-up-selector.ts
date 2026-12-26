import { Type } from "typebox";
import { Value } from "typebox/value";
import { REVIEW_FINDING_REFERENCE_PATTERN } from "../../reconciliation-types.ts";
import { REVIEW_LIMITS, REVIEW_NONBLANK_PATTERN } from "../../review-limits.ts";
import { isRecord } from "./submission-fields.ts";

const conversationId = Type.String({
  minLength: 1,
  maxLength: 128,
  pattern: REVIEW_NONBLANK_PATTERN,
  description: "Conversation reference from a completed review_run task.",
});

const callerDisposition = Type.Object(
  {
    ref: Type.String({ maxLength: 32, pattern: REVIEW_FINDING_REFERENCE_PATTERN }),
    status: Type.Enum(["fixed", "accepted"], { type: "string" }),
    reason: Type.String({
      maxLength: REVIEW_LIMITS.reconciliationExplanationCharacters,
      pattern: REVIEW_NONBLANK_PATTERN,
    }),
  },
  { additionalProperties: false },
);

/** Partial assessment of one saved change assignment, never a full verdict. */
export const verifyTaskSchema = Type.Object(
  {
    verify: Type.Object(
      {
        conversationId,
        dispositions: Type.Optional(
          Type.Array(callerDisposition, {
            description:
              "Claims only, not evidence. Use each predecessor reference (F1, …) at most once.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
  },
  {
    additionalProperties: false,
    description:
      "Partially verify fixes and their effects for a completed change task. Never satisfies a full review.",
  },
);

/** A single selector for every change task in a completed report. */
export const batchVerificationSchema = Type.Object(
  {
    verify: Type.Object(
      {
        followUpId: Type.String({ minLength: 1, maxLength: 128, pattern: REVIEW_NONBLANK_PATTERN }),
        dispositions: Type.Optional(
          Type.Array(
            Type.Object(
              {
                taskId: Type.String({
                  maxLength: REVIEW_LIMITS.taskIdCharacters,
                  pattern: REVIEW_NONBLANK_PATTERN,
                }),
                ...callerDisposition.properties,
              },
              { additionalProperties: false },
            ),
          ),
        ),
      },
      { additionalProperties: false },
    ),
  },
  {
    additionalProperties: false,
    description: "Use alone to verify all tasks of one report by followUpId. Partial checks only.",
  },
);

/** Full reassessment of a saved task. */
export const continueTaskSchema = Type.Object(
  {
    continue: Type.Object({ conversationId }, { additionalProperties: false }),
  },
  {
    additionalProperties: false,
    description:
      "Review Follow-up: fully reassess one saved task on the current target with its original assignment.",
  },
);

/** Recognize a continuation selector even before task validation is complete. */
export function isFollowUpTask(task: Record<string, unknown>): boolean {
  return Object.hasOwn(task, "continue") && task.continue !== undefined && task.continue !== null;
}

/** Recognize a verification selector even while its arguments are streaming. */
export function isVerificationTask(task: Record<string, unknown>): boolean {
  return Object.hasOwn(task, "verify") && task.verify !== undefined && task.verify !== null;
}

/** Recognize batch verification while the call is streaming. */
export function isBatchVerification(task: unknown) {
  return isRecord(task) && isRecord(task.verify) && "followUpId" in task.verify;
}

/** Batch verification inherits every assignment, allowing a new target but no pilot selection. */
export function selectedBatchVerification(input: Record<string, unknown>, tasks: unknown[]) {
  const selector = tasks.find((task) => Value.Check(batchVerificationSchema, task));
  if (!selector) return undefined;
  if (tasks.length !== 1) throw new Error("Use followUpId alone in tasks.");
  if (
    input.selectedSlots !== undefined ||
    input.additionalReviewer !== undefined ||
    input.primaryExecutionId !== undefined
  )
    throw new Error("Batch Fix Verification cannot select pilot reviewers.");
  return selector.verify;
}
