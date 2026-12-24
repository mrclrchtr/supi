import type { Static } from "typebox";
import { Type } from "typebox";
import { FINDING_CORRECTNESS, FINDING_RELEVANCE } from "../../feedback/records.ts";
import { secondOpinionPilotActive } from "../../pilot-rollout.ts";

const localTarget = {
  taskId: Type.String({ minLength: 1 }),
  findingPosition: Type.Integer({ minimum: 0 }),
};
const duplicateTarget = secondOpinionPilotActive
  ? Type.Object(
      { ...localTarget, executionId: Type.Optional(Type.String({ minLength: 1 })) },
      {
        additionalProperties: false,
        description:
          "Same cause in this Review, or supply executionId for another complete report in the same comparison.",
      },
    )
  : Type.Object(localTarget, {
      additionalProperties: false,
      description:
        "Another finding in the same Review, including across tasks, that is an obvious duplicate.",
    });

const assessmentSchema = Type.Object(
  {
    taskId: Type.String({
      minLength: 1,
      description: "Review Task id that reported the finding.",
    }),
    findingPosition: Type.Integer({
      minimum: 0,
      description: "Zero-based position in that task's original ordered findings.",
    }),
    correctness: Type.Enum(FINDING_CORRECTNESS, {
      type: "string",
      description:
        "Correctness against the reviewed target: confirmed, refuted, uncertain after checking, or unverified when not checked.",
    }),
    relevance: Type.Enum(FINDING_RELEVANCE, {
      type: "string",
      description:
        "Current relevance to the live checkout, kept separate from correctness: relevant, no-longer-applicable, or unknown.",
    }),
    duplicateOf: Type.Optional(duplicateTarget),
  },
  { additionalProperties: false },
);

/** Parameter schema for review_feedback, shared by its spec and execution. */
export const reviewFeedbackParameters = Type.Object(
  {
    executionId: Type.String({
      minLength: 1,
      description: "Review ID shown in the complete Review report.",
    }),
    assessments: Type.Array(assessmentSchema, {
      description: "One combined batch of Finding Assessments for that Review.",
    }),
  },
  { additionalProperties: false },
);

/** Validated review_feedback parameters. */
export type ReviewFeedbackParams = Static<typeof reviewFeedbackParameters>;
