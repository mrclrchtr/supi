import { Type } from "typebox";
import { REVIEW_LIMITS, REVIEW_NONBLANK_PATTERN } from "../../review-limits.ts";

function endpointSchema() {
  return Type.String({
    maxLength: 512,
    pattern: "^\\S+$",
  });
}

/** Advisory path scope for a Review. */
export const scopePathsSchema = Type.Array(
  Type.String({
    maxLength: REVIEW_LIMITS.reviewScopePathCharacters,
    pattern: REVIEW_NONBLANK_PATTERN,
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
  "Omit for the current filesystem, or select workingTree or committed. Endpoints are commits, not ranges. from is compared two-dot: for branch work pass the merge base, not the base branch tip. A Review Follow-up keeps the original change before commit; a different base needs a fresh review. Exception for partial verification only: for a single cleanly rebased commit plus bounded fixes, use followUpId and full committed from/to hashes. All-state batches omit from.";

/** Mutually exclusive working tree and committed Review Targets. */
export const targetSchema = Type.Object(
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
