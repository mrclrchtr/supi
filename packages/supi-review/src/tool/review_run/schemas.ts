import { Type } from "typebox";
import { packageProfiles } from "../../package-profiles.ts";
import type { ReviewProfileSummary } from "../../profile-catalogue.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";

const sourceSchema = Type.Object(
  {
    path: Type.String({
      maxLength: REVIEW_LIMITS.criteriaPathCharacters,
      pattern: "\\S",
      description: "Repository-relative file in the frozen after state.",
    }),
    section: Type.Optional(
      Type.Array(Type.String({ pattern: "\\S" }), {
        minItems: 1,
        description: "Markdown heading path, outermost first. Omit for the whole file.",
      }),
    ),
  },
  { additionalProperties: false },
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
    pattern: "\\S",
    description:
      "Review objective and criteria. Repository instruction files are supplied automatically. Use sources for repository rules; quote applicable requirements from external sources with section headings. Add known requirement-to-source/test locations as navigation hints, not proof of coverage; omit unknown mappings rather than investigating just to fill them.",
  });
  const reviewTaskSchema = Type.Object(
    {
      id: Type.String({
        maxLength: REVIEW_LIMITS.taskIdCharacters,
        pattern: "\\S",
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

  return Type.Object(
    {
      sharedContext: Type.Optional(
        Type.String({
          maxLength: REVIEW_LIMITS.sharedContextCharacters,
          pattern: "\\S",
          description:
            "Batch-wide context; exclude task-specific instructions. When known, report checks as completed, pending, or not checked and identify their revision; omit full logs.",
        }),
      ),
      tasks: Type.Array(reviewTaskSchema, {
        minItems: 1,
        maxItems: 4,
        description: "Results keep caller order; task ids must be unique.",
      }),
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
      pattern: "\\S",
      description: "Short, specific assertion of one problem.",
    }),
    description: Type.String({
      maxLength: REVIEW_LIMITS.findingDescriptionCharacters,
      pattern: "\\S",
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
              "Target-relative path only; a leading @ is accepted. Do not use absolute paths or .. segments.",
          }),
          startLine: Type.Integer({ minimum: 1, description: "First 1-based inclusive line." }),
          endLine: Type.Optional(
            Type.Integer({
              minimum: 1,
              description:
                "Last 1-based inclusive line; omit for a single-line finding, otherwise must be at least startLine.",
            }),
          ),
        },
        {
          additionalProperties: false,
          description: "Optional exact source span for this finding.",
        },
      ),
    ),
  },
  { additionalProperties: false },
);

/** TypeBox schema for the submit_review tool parameters (provider-visible). */
export const reviewSubmissionSchema = Type.Object(
  {
    summary: Type.String({
      maxLength: REVIEW_LIMITS.summaryCharacters,
      pattern: "\\S",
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
            pattern: "\\S",
            description: "Use only when status is incomplete; omit it when status is complete.",
          }),
        ),
      },
      {
        additionalProperties: false,
        description:
          "Required structured criteria coverage statement; a clean review with sufficient criteria must report complete, and incomplete coverage cannot support a definitive verdict on its own.",
      },
    ),
  },
  { additionalProperties: false },
);
