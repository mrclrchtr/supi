import { type Static, Type } from "typebox";

const nullableNumber = Type.Union([Type.Number(), Type.Null()]);

/** Exact capacity-only result, shared by concise, inline, and file-reference paths. */
export const contextPressureSnapshotSchema = Type.Object(
  {
    modelName: Type.String(),
    contextWindow: nullableNumber,
    usedTokens: Type.Number(),
    usagePercent: nullableNumber,
    compactionEnabled: Type.Boolean(),
    reserveTokens: Type.Number(),
    headroomTokens: nullableNumber,
    pressurePercent: nullableNumber,
    compacted: Type.Boolean(),
    approximationNote: Type.Union([Type.String(), Type.Null()]),
  },
  { additionalProperties: false },
);

const nullableString = Type.Union([Type.String(), Type.Null()]);

const promptPartSchema = Type.Object(
  { name: Type.String(), tokens: Type.Number(), source: Type.String(), owner: nullableString },
  { additionalProperties: false },
);

const toolDeclarationSchema = Type.Object(
  {
    name: Type.String(),
    tokens: Type.Number(),
    source: Type.String(),
    owner: nullableString,
    activation: Type.Object(
      {
        kind: Type.Union([
          Type.Literal("default"),
          Type.Literal("gated"),
          Type.Literal("external"),
        ]),
        causes: Type.Array(
          Type.Object(
            {
              owner: Type.String(),
              setting: nullableString,
              scope: Type.Union([
                Type.Literal("project"),
                Type.Literal("global"),
                Type.Literal("default"),
                Type.Null(),
              ]),
            },
            { additionalProperties: false },
          ),
        ),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

const attributionSchema = Type.Object(
  {
    calibrationFactor: nullableNumber,
    estimatedTokens: Type.Number(),
    categories: Type.Object(
      {
        systemPrompt: Type.Number(),
        toolDeclarations: Type.Number(),
        userMessages: Type.Number(),
        assistantMessages: Type.Number(),
        toolCalls: Type.Number(),
        toolResults: Type.Number(),
        otherMessages: Type.Number(),
        unattributed: Type.Number(),
      },
      { additionalProperties: false },
    ),
    promptSections: Type.Array(
      Type.Object(
        {
          name: Type.String(),
          tokens: Type.Number(),
          source: Type.String(),
          owner: nullableString,
          parts: Type.Array(promptPartSchema),
        },
        { additionalProperties: false },
      ),
    ),
    toolDeclarations: Type.Array(toolDeclarationSchema),
    injectedFiles: Type.Array(
      Type.Object(
        { file: Type.String(), turn: Type.Number(), tokens: Type.Number(), lines: Type.Number() },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

const attributionFileSchema = Type.Object(
  { path: Type.String(), bytes: Type.Integer({ minimum: 0 }) },
  { additionalProperties: false },
);

/**
 * Capacity fields, plus in full mode either the complete inline attribution or a reference to
 * a file that holds the complete result.
 *
 * One object instead of one union variant per outcome: codemode's "resolves to" line, sent with
 * every request, lists the fields of every variant, which repeated the capacity fields three
 * times.
 */
export const contextReportOutputSchema = Type.Object(
  {
    ...contextPressureSnapshotSchema.properties,
    attribution: Type.Optional({
      ...attributionSchema,
      description: "Present in full mode when the result fits inline.",
    }),
    attributionFile: Type.Optional({
      ...attributionFileSchema,
      description:
        "Present in full mode instead of attribution when the result is too large to inline; the file holds the complete result as JSON.",
    }),
  },
  { additionalProperties: false },
);

/** Capacity-only native result. */
export type ContextReportSnapshot = Static<typeof contextPressureSnapshotSchema>;

/** Complete focused result before applying the inline output limit. */
export type ContextReportInlineResult = ContextReportSnapshot & {
  attribution: Static<typeof attributionSchema>;
};

/** JSON-serializable public contract, independent of the human report details. */
export type ContextReportOutput = Static<typeof contextReportOutputSchema>;
