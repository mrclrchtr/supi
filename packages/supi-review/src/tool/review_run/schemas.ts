import { Type } from "typebox";
import { packageProfiles } from "../../package-profiles.ts";
import type { ReviewProfileSummary } from "../../profile-catalogue.ts";
import {
  REVIEW_FINDING_DISPOSITIONS,
  REVIEW_FINDING_REFERENCE_PATTERN,
} from "../../reconciliation-types.ts";
import { REVIEW_LIMITS, REVIEW_NONBLANK_PATTERN } from "../../review-limits.ts";
import { GITHUB_ISSUE_PATTERN } from "../../review-profile.ts";
import {
  batchVerificationSchema,
  continueTaskSchema,
  verifyTaskSchema,
} from "./follow-up-selector.ts";
import { resumeTaskSchema } from "./resume-selector.ts";
import { blockerLinks, verificationDetail } from "./verification-fields.ts";

const section = Type.Optional(
  Type.Array(Type.String({ pattern: REVIEW_NONBLANK_PATTERN }), {
    minItems: 1,
    description: "Markdown heading path, outermost first. Omit for the whole file or body.",
  }),
);
const sourceSchema = Type.Union([
  Type.Object(
    {
      path: Type.String({
        maxLength: REVIEW_LIMITS.criteriaPathCharacters,
        pattern: REVIEW_NONBLANK_PATTERN,
        description: "Repository-relative file in the frozen after state.",
      }),
      section,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      githubIssue: Type.String({
        pattern: GITHUB_ISSUE_PATTERN.source,
        description: "owner/repo#123. Current issue body, refreshed on continue and verify.",
      }),
      section,
    },
    { additionalProperties: false },
  ),
]);

/** One inline assignment for all selected pilot slots. */
export const secondOpinionsSchema = Type.Object(
  {
    slots: Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, uniqueItems: true }),
    instructions: Type.String({
      maxLength: REVIEW_LIMITS.taskInstructionCharacters,
      pattern: REVIEW_NONBLANK_PATTERN,
    }),
    sources: Type.Optional(Type.Array(sourceSchema, { minItems: 1 })),
  },
  {
    additionalProperties: false,
    description:
      "Pilot: start these slots with one shared assignment after a fresh background primary change (full committed hashes). Omit selectedSlots and standalone fields.",
  },
);

/** Expose only the session's available profiles, never their instructions or sources. */
export function reviewInputSchemaFor(profiles: readonly ReviewProfileSummary[]) {
  const catalogue = new Map<string, ReviewProfileSummary>(
    packageProfiles.map((profile) => [profile.id, profile]),
  );
  for (const profile of profiles) catalogue.set(profile.id, profile);
  const entries = [...catalogue.values()];
  const ids = entries.filter((profile) => !profile.unavailable).map((profile) => profile.id);
  const instructions = Type.String({
    maxLength: REVIEW_LIMITS.taskInstructionCharacters,
    pattern: REVIEW_NONBLANK_PATTERN,
    description:
      "Review objective and criteria. Repository instruction files are supplied automatically. Use sources for repository rules and GitHub issues; quote applicable requirements from other external sources with section headings. Add known requirement-to-source/test locations as navigation hints, not proof of coverage; omit unknown mappings rather than investigating just to fill them.",
  });
  const reviewTaskSchema = Type.Object(
    {
      id: Type.String({
        maxLength: REVIEW_LIMITS.taskIdCharacters,
        pattern: REVIEW_NONBLANK_PATTERN,
        description: "Task id for its result, such as standards or spec.",
      }),
      instructions: ids.length ? Type.Optional(instructions) : instructions,
      ...(ids.length
        ? {
            profile: Type.Optional(
              Type.Enum(ids, {
                type: "string",
                description: [
                  "Use a profile, inline instructions, or both. Explicit instructions take precedence; all sources are required.",
                  "Built-in change profiles: " +
                    packageProfiles.map((p) => p.id).join(", ") +
                    ". State tasks require a project profile or inline instructions. Reload after adding project overrides.",
                  ...entries.map(({ id, description }) => `${id}: ${description}`),
                ].join("\n"),
              }),
            ),
          }
        : {}),
      sources: Type.Optional(
        Type.Array(sourceSchema, {
          minItems: 1,
          description: "Authoritative criteria supplied to the reviewer.",
        }),
      ),
      mode: Type.Enum(["change", "state"] as const, {
        type: "string",
        description:
          "Evidence view: change uses one non-empty before-and-after change; state uses only the frozen after state.",
      }),
    },
    {
      additionalProperties: false,
      ...(!ids.length && {
        description: `Built-in change profiles blocked by unavailable project overrides. ${[...new Set(entries.map(({ description }) => description))].join(" ")}`,
      }),
    },
  );

  const tasks = Type.Array(
    Type.Union([
      reviewTaskSchema,
      continueTaskSchema,
      verifyTaskSchema,
      batchVerificationSchema,
      resumeTaskSchema,
    ]),
    {
      minItems: 1,
      maxItems: 4,
      description: "Fresh tasks, follow-ups or verifications in order, or one resume.",
    },
  );
  return Type.Object(
    {
      sharedContext: Type.Optional(
        Type.String({
          maxLength: REVIEW_LIMITS.sharedContextCharacters,
          pattern: REVIEW_NONBLANK_PATTERN,
          description:
            "Batch-wide context for fresh tasks only; exclude task-specific instructions. Omit if any task uses continue, verify, or resume. When known, report checks as completed, pending, or not checked and identify their revision; omit full logs.",
        }),
      ),
      tasks,
    },
    {
      additionalProperties: false,
      description: "Complete reviewer context and one to four independent Review Tasks.",
    },
  );
}

/** Package defaults before a trusted project catalogue is available. */
export const reviewInputSchema = reviewInputSchemaFor([]);

/** TypeBox schema for a single structured finding (provider-visible). */
export const reviewFindingSchema = Type.Object(
  {
    title: Type.String({
      maxLength: REVIEW_LIMITS.findingTitleCharacters,
      pattern: REVIEW_NONBLANK_PATTERN,
      description: "Short, specific assertion of one problem.",
    }),
    description: Type.String({
      maxLength: REVIEW_LIMITS.findingDescriptionCharacters,
      pattern: REVIEW_NONBLANK_PATTERN,
      description: "Concrete evidence, consequence, and needed correction.",
    }),
    blocksAcceptance: Type.Boolean({
      description:
        "True only when the reviewed target should not be accepted as satisfying the Review Task until this is corrected.",
    }),
    impact: Type.Enum(["low", "medium", "high"] as const, {
      type: "string",
      description: "Downside if unfixed, not the size of the correction.",
    }),
    effort: Type.Enum(["small", "medium", "large"] as const, {
      type: "string",
      description: "Estimated correction size, not issue severity.",
    }),
    confidence: Type.Number({
      minimum: 0,
      maximum: 1,
      description: "Evidence confidence from 0 through 1; no confidence threshold is applied.",
    }),
    location: Type.Optional(
      Type.Object(
        {
          path: Type.String({
            minLength: 1,
            maxLength: REVIEW_LIMITS.locationPathCharacters,
            description:
              "Target-relative path only; a leading @ is literal. Do not use absolute paths or .. segments.",
          }),
          startLine: Type.Integer({ minimum: 1, description: "First 1-based inclusive line." }),
          endLine: Type.Optional(
            Type.Integer({
              minimum: 1,
              description:
                "Last 1-based inclusive line for a multi-line finding; must be at least startLine.",
            }),
          ),
        },
        {
          additionalProperties: false,
          description: "Exact source span when known.",
        },
      ),
    ),
  },
  { additionalProperties: false },
);

/** TypeBox schema for one explained predecessor-finding disposition (provider-visible). */
export const reviewFindingReconciliationSchema = Type.Object(
  {
    reference: Type.String({
      minLength: 1,
      maxLength: 32,
      pattern: REVIEW_FINDING_REFERENCE_PATTERN,
      description: "Stable predecessor finding reference from the Reviewer Packet, such as F1.",
    }),
    disposition: Type.Enum(REVIEW_FINDING_DISPOSITIONS, {
      type: "string",
      description:
        "open links a current finding; resolved verifies the fix; not_applicable explains why it no longer applies; unverified names the evidence gap.",
    }),
    explanation: Type.String({
      maxLength: REVIEW_LIMITS.reconciliationExplanationCharacters,
      pattern: REVIEW_NONBLANK_PATTERN,
      description:
        "Why this disposition holds, with the verification evidence, reason it no longer applies, or evidence gap.",
    }),
    currentFinding: Type.Optional(
      Type.Integer({
        minimum: 1,
        description:
          "1-based position of the linked current finding in findings; required only for open.",
      }),
    ),
  },
  { additionalProperties: false },
);

function reviewSubmissionFields() {
  return {
    summary: Type.String({
      maxLength: REVIEW_LIMITS.summaryCharacters,
      pattern: REVIEW_NONBLANK_PATTERN,
      description: "Brief task conclusion, required even when findings is empty.",
    }),
    findings: Type.Array(reviewFindingSchema, {
      maxItems: REVIEW_LIMITS.findingsPerTask,
      description: "Findings in intended order; use [] after a clean review (at most 20 findings).",
    }),
    criteriaCoverage: Type.Object(
      {
        status: Type.Enum(["complete", "incomplete"] as const, {
          type: "string",
          description:
            "complete when the supplied Review Criteria were sufficient (this includes a clean review); incomplete only when an identified Review Criteria source was actually unavailable.",
        }),
        reason: Type.Optional(
          Type.String({
            maxLength: REVIEW_LIMITS.criteriaCoverageReasonCharacters,
            pattern: REVIEW_NONBLANK_PATTERN,
            description: "Name the unavailable criteria source only when status is incomplete.",
          }),
        ),
      },
      {
        additionalProperties: false,
        description:
          "Required structured criteria coverage statement; a clean review with sufficient criteria must report complete, and incomplete coverage cannot support a definitive verdict on its own.",
      },
    ),
  };
}

/** TypeBox schema for the fresh submit_review execution contract. */
export const reviewSubmissionSchema = Type.Object(reviewSubmissionFields(), {
  additionalProperties: false,
});

/** TypeBox schema for Review Follow-up submit_review parameters. */
export const reviewFollowUpSubmissionSchema = Type.Object(
  {
    ...reviewSubmissionFields(),
    reconciliation: Type.Optional(
      Type.Array(reviewFindingReconciliationSchema, {
        description:
          "Exactly one explained disposition per predecessor finding reference listed in the Reviewer Packet; required only when predecessor findings exist.",
      }),
    ),
  },
  { additionalProperties: false },
);

/** Focused submit_review only. Neither full assessment accepts limitations or partial coverage. */
export const verificationSubmissionSchema = Type.Object(
  {
    ...reviewSubmissionFields(),
    coverage: Type.Object(
      {
        status: Type.Enum(["complete", "incomplete", "unbounded"] as const, { type: "string" }),
        reason: Type.Optional(
          Type.String({
            ...verificationDetail,
            description:
              "Explain the inspection gap only when coverage is incomplete or unbounded.",
          }),
        ),
        checked: verificationDetail,
        excluded: verificationDetail,
      },
      { additionalProperties: false },
    ),
    blockerLinks,
    reopened: Type.Optional(
      Type.Array(
        Type.Object(
          {
            reference: reviewFindingReconciliationSchema.properties.reference,
            currentFinding: Type.Integer({ minimum: 1 }),
            newEvidence: verificationDetail,
          },
          { additionalProperties: false },
        ),
      ),
    ),
    reconciliation: Type.Array(
      Type.Object(
        {
          ...reviewFindingReconciliationSchema.properties,
          disposition: Type.Enum([...REVIEW_FINDING_DISPOSITIONS, "accepted"] as const, {
            type: "string",
          }),
          unchanged: Type.Optional(
            Type.Boolean({
              description:
                "Fix Verification only. Set true only for an open, unchanged advisory after tracing effects. Otherwise omit or use null if required.",
            }),
          ),
          authorization: Type.Optional(
            Type.Object(
              {
                by: Type.String({
                  ...verificationDetail,
                  description: "Decision-maker explicitly named in the quote.",
                }),
                quote: Type.String({
                  ...verificationDetail,
                  description:
                    "Binding decision authorizing this limitation, not a requirement or caller claim.",
                }),
              },
              { additionalProperties: false, description: "Required only for accepted." },
            ),
          ),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

/** Keep the same provider declaration across rounds. Execution still checks the exact assessment schema. */
export const reviewerToolSchema = Type.Object(
  {
    ...verificationSubmissionSchema.properties,
    coverage: Type.Optional(verificationSubmissionSchema.properties.coverage),
    reconciliation: Type.Optional(verificationSubmissionSchema.properties.reconciliation),
  },
  { additionalProperties: false },
);

/** Full reassessments with closed history may reopen a limitation, never accept a new one. */
export const reassessmentSubmissionSchema = Type.Object(
  {
    ...reviewFollowUpSubmissionSchema.properties,
    reopened: verificationSubmissionSchema.properties.reopened,
  },
  { additionalProperties: false },
);
