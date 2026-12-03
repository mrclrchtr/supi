import { type Static, Type } from "typebox";

const paramShapeSchema = Type.Union([
  Type.Object(
    { kind: Type.Literal("string"), len: Type.Number(), multiline: Type.Boolean() },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal("number") }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal("boolean") }, { additionalProperties: false }),
  Type.Object(
    { kind: Type.Literal("object"), keyCount: Type.Number() },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal("array"), len: Type.Number() }, { additionalProperties: false }),
]);

const causeSchema = Type.Union([
  Type.Object(
    {
      type: Type.Enum(["compaction", "branch_summary", "prompt_change", "unknown"], {
        type: "string",
      }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { type: Type.Literal("model_change"), model: Type.String() },
    { additionalProperties: false },
  ),
  Type.Object(
    { type: Type.Literal("idle"), idleGapMinutes: Type.Number() },
    { additionalProperties: false },
  ),
]);

const findingSchema = Type.Object(
  {
    sessionId: Type.String(),
    turnIndex: Type.Number(),
    previousRate: Type.Optional(Type.Number()),
    currentRate: Type.Optional(Type.Number()),
    drop: Type.Number(),
    cause: causeSchema,
    toolsBefore: Type.Array(
      Type.Object(
        {
          toolName: Type.String(),
          paramKeys: Type.Array(Type.String()),
          paramShapes: Type.Record(Type.String(), paramShapeSchema),
        },
        { additionalProperties: false },
      ),
    ),
    idleGapMinutes: Type.Optional(Type.Number()),
    missedTokens: Type.Optional(Type.Number()),
    missedCost: Type.Optional(Type.Number()),
    modelChanged: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const scanFields = {
  sessionsScanned: Type.Number(),
  turnsAnalyzed: Type.Number(),
};
const findingLimitFields = {
  findingsTotal: Type.Optional(Type.Number()),
  findingsLimit: Type.Optional(Type.Number()),
};

const breakdownSchema = Type.Object(
  {
    pattern: Type.Literal("breakdown"),
    ...scanFields,
    breakdown: Type.Object(
      {
        compaction: Type.Number(),
        branch_summary: Type.Number(),
        model_change: Type.Number(),
        prompt_change: Type.Number(),
        unknown: Type.Number(),
        idle: Type.Number(),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

const findingsSchema = Type.Object(
  {
    pattern: Type.Enum(["hotspots", "correlate", "idle"], { type: "string" }),
    ...scanFields,
    findings: Type.Array(findingSchema),
    ...findingLimitFields,
  },
  { additionalProperties: false },
);

/** Existing spill summary; the referenced file contains the complete query-limited public data. */
export const forensicsSpillSchema = Type.Object(
  {
    truncated: Type.Literal(true),
    fullOutputPath: Type.String(),
    totalLines: Type.Number(),
    totalBytes: Type.Number(),
    maxLines: Type.Number(),
    maxBytes: Type.Number(),
    pattern: Type.Enum(["hotspots", "breakdown", "correlate", "idle"], { type: "string" }),
    since: Type.String(),
    minDrop: Type.Number(),
    maxSessions: Type.Number(),
    limit: Type.Number(),
    ...findingLimitFields,
    ...scanFields,
  },
  { additionalProperties: false },
);

/**
 * Native cache_forensics contract: a complete public result (breakdown or findings) or an
 * all-or-spill summary.
 *
 * One flat union: Pi's codemode "resolves to" line lists field names only when every variant is
 * an object, and prints the whole type for a union nested in a union.
 */
export const cacheForensicsOutputSchema = Type.Union([
  breakdownSchema,
  findingsSchema,
  forensicsSpillSchema,
]);

/** JSON-serializable public result accepted by the registered output schema. */
export type ForensicsOutput = Static<typeof cacheForensicsOutputSchema>;
