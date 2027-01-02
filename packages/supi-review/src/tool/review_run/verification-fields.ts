import { Type } from "typebox";
import { REVIEW_LIMITS, REVIEW_NONBLANK_PATTERN } from "../../review-limits.ts";

/** Bounded evidence shared by verification-only fields. */
export const verificationDetail = Type.String({
  pattern: REVIEW_NONBLANK_PATTERN,
  maxLength: REVIEW_LIMITS.reconciliationExplanationCharacters,
});

/** New blocking findings must be attributable even without a reconciliation link. */
export const blockerLinks = Type.Optional(
  Type.Array(
    Type.Object(
      {
        currentFinding: Type.Integer({ minimum: 1 }),
        basis: Type.String({ pattern: "^(fix|F[1-9][0-9]*)$", maxLength: 32 }),
        explanation: verificationDetail,
      },
      { additionalProperties: false },
    ),
    {
      description:
        "Fix Verification only. Link each new blocker (1-based) to the fix or a predecessor reference and explain its effect.",
    },
  ),
);
