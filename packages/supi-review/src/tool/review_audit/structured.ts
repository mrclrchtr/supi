import { type Static, Type } from "typebox";

const pageProperties = {
  text: Type.String({
    description: "Selected page only, without synthetic paging notices or empty-page markers.",
  }),
  offset: Type.Integer({ minimum: 0 }),
  nextOffset: Type.Optional(Type.Integer({ minimum: 0 })),
  totalCharacters: Type.Integer({ minimum: 0 }),
};
const outlineRow = Type.Object(
  {
    index: Type.Integer({ minimum: 0 }),
    role: Type.String(),
    contentKinds: Type.Array(Type.String()),
    contentCharacters: Type.Integer({ minimum: 0 }),
    toolNames: Type.Array(Type.String()),
    stopReason: Type.Optional(Type.String()),
    hasError: Type.Boolean(),
  },
  { additionalProperties: false },
);

/**
 * Native data for exactly the selected audit view/page, never an implicit full replay; page
 * completion says nothing about Criteria Coverage.
 *
 * One object instead of one union variant per `mode`: codemode's "resolves to" line, sent with
 * every request, lists the fields of every variant, which repeated the paging fields four times.
 * Variant fields are optional and document the `mode` they belong to.
 */
export const reviewAuditOutputSchema = Type.Object(
  {
    mode: Type.Enum(["list", "outline", "message", "raw"], { type: "string" }),
    ...pageProperties,
    audits: Type.Optional(
      Type.Array(
        Type.Object(
          { artifactId: Type.String(), expiresAt: Type.String() },
          { additionalProperties: false },
        ),
        { description: "Present when mode is list." },
      ),
    ),
    totalAudits: Type.Optional(
      Type.Integer({ minimum: 0, description: "Present when mode is list." }),
    ),
    artifactId: Type.Optional(
      Type.String({ description: "Present when mode is outline, message, or raw." }),
    ),
    rows: Type.Optional(Type.Array(outlineRow, { description: "Present when mode is outline." })),
    messageIndexes: Type.Optional(
      Type.Array(Type.Integer({ minimum: 0 }), { description: "Present when mode is outline." }),
    ),
    totalMessages: Type.Optional(
      Type.Integer({ minimum: 0, description: "Present when mode is outline." }),
    ),
    messageIndex: Type.Optional(
      Type.Integer({ minimum: 0, description: "Present when mode is message." }),
    ),
  },
  { additionalProperties: false },
);

/** Script contract; `mode` names the view the optional fields belong to. */
export type ReviewAuditOutput = Static<typeof reviewAuditOutputSchema>;
