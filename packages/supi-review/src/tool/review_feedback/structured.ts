import { type Static, Type } from "typebox";
import {
  REVIEW_FEEDBACK_OUTCOMES,
  REVIEW_FEEDBACK_REJECTION_FIELDS,
  REVIEW_FEEDBACK_REJECTION_REASONS,
  REVIEW_FEEDBACK_UNAVAILABLE_REASONS,
} from "../../feedback/assessments.ts";
import { DUPLICATE_LINK_REJECTION_REASONS } from "../../feedback/duplicate-links.ts";
import { FINDING_CORRECTNESS, FINDING_RELEVANCE } from "../../feedback/records.ts";
import { secondOpinionPilotActive } from "../../pilot-rollout.ts";

const findingReferenceSchema = Type.Object(
  {
    taskId: Type.String(),
    findingPosition: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

const assessmentSchema = Type.Object(
  {
    taskId: Type.String(),
    findingPosition: Type.Integer({ minimum: 0 }),
    correctness: Type.Enum(FINDING_CORRECTNESS, { type: "string" }),
    relevance: Type.Enum(FINDING_RELEVANCE, { type: "string" }),
    duplicateOf: Type.Optional(
      secondOpinionPilotActive
        ? Type.Object(
            {
              ...findingReferenceSchema.properties,
              executionId: Type.Optional(Type.String()),
            },
            { additionalProperties: false },
          )
        : findingReferenceSchema,
    ),
  },
  { additionalProperties: false },
);

const rejectionSchema = Type.Object(
  {
    taskId: Type.String(),
    findingPosition: Type.Integer({ minimum: 0 }),
    field: Type.Enum(REVIEW_FEEDBACK_REJECTION_FIELDS, { type: "string" }),
    reason: secondOpinionPilotActive
      ? Type.Enum(REVIEW_FEEDBACK_REJECTION_REASONS, { type: "string" })
      : Type.Enum(DUPLICATE_LINK_REJECTION_REASONS, { type: "string" }),
  },
  { additionalProperties: false },
);

/** Native data of one review_feedback call: accepted, rejected and still-missing references. */
export const reviewFeedbackOutputSchema = Type.Object(
  {
    executionId: Type.String(),
    outcome: Type.Enum(REVIEW_FEEDBACK_OUTCOMES, { type: "string" }),
    recorded: Type.Array(assessmentSchema),
    rejected: Type.Array(rejectionSchema),
    missing: Type.Array(findingReferenceSchema),
    unavailableReason: Type.Optional(
      Type.Enum(REVIEW_FEEDBACK_UNAVAILABLE_REASONS, { type: "string" }),
    ),
  },
  { additionalProperties: false },
);

/** Script contract; `outcome` names the state of the submission. */
export type ReviewFeedbackOutput = Static<typeof reviewFeedbackOutputSchema>;
