import { type Static, type TSchema, Type } from "typebox";

const closed = { additionalProperties: false };
const count = Type.Integer({ minimum: 0 });
const mode = Type.Enum(["change", "state"]);
const identity = { taskId: Type.String(), mode };
const settled = {
  ...identity,
  issueSources: Type.Optional(
    Type.Array(
      Type.Object(
        {
          githubIssue: Type.String(),
          url: Type.String(),
          fetchedAt: Type.String(),
          sha256: Type.String(),
          excerptSha256: Type.String(),
          selections: Type.Array(Type.Union([Type.Array(Type.String()), Type.Null()])),
        },
        closed,
      ),
    ),
  ),
};
const workspaceReceipt = Type.Object(
  {
    fromCommit: Type.Optional(Type.String()),
    toCommit: Type.String(),
    includeUncommittedChanges: Type.Boolean(),
    observedDiffHash: Type.String(),
  },
  closed,
);

const finding = Type.Object(
  {
    title: Type.String(),
    description: Type.String(),
    blocksAcceptance: Type.Boolean(),
    impact: Type.Enum(["low", "medium", "high"]),
    effort: Type.Enum(["small", "medium", "large"]),
    confidence: Type.Number(),
    location: Type.Optional(
      Type.Object(
        {
          path: Type.String(),
          startLine: Type.Integer(),
          endLine: Type.Integer(),
        },
        closed,
      ),
    ),
  },
  closed,
);

const completed = {
  ...settled,
  status: Type.Literal("completed"),
  conversationId: Type.Optional(Type.String()),
  checkpointUnavailable: Type.Optional(Type.Enum(["missing-context", "empty-delta"])),
  summary: Type.String(),
  findings: Type.Array(finding),
  findingReferences: Type.Optional(Type.Array(Type.String())),
  criteriaCoverage: Type.Union([
    Type.Object({ status: Type.Literal("complete") }, closed),
    Type.Object({ status: Type.Literal("incomplete"), reason: Type.String() }, closed),
  ]),
  reconciliation: Type.Array(
    Type.Object(
      {
        reference: Type.String(),
        title: Type.String(),
        blocksAcceptance: Type.Boolean(),
        carried: Type.Boolean(),
        disposition: Type.Enum(["open", "resolved", "not_applicable", "unverified", "accepted"]),
        explanation: Type.String(),
        currentFinding: Type.Optional(Type.Integer({ minimum: 1 })),
      },
      closed,
    ),
  ),
  reopened: Type.Array(
    Type.Object(
      {
        reference: Type.String(),
        currentFinding: Type.Integer({ minimum: 1 }),
        newEvidence: Type.String(),
      },
      closed,
    ),
  ),
};

const scope = { checked: Type.String(), excluded: Type.String() };
const interrupted = {
  ...settled,
  resumeId: Type.Optional(Type.String()),
  resumeUnavailable: Type.Optional(Type.String()),
};
const result = Type.Union([
  Type.Object(
    {
      ...completed,
      assessment: Type.Literal("full"),
      verdict: Type.Enum(["pass", "pass_with_findings", "issues", "incomplete"]),
    },
    closed,
  ),
  Type.Object(
    {
      ...completed,
      mode: Type.Literal("change"),
      assessment: Type.Literal("verification"),
      outcome: Type.Enum(["verified", "issues", "incomplete", "full_review_required"]),
      coverage: Type.Union([
        Type.Object({ ...scope, status: Type.Literal("complete") }, closed),
        Type.Object(
          { ...scope, status: Type.Enum(["incomplete", "unbounded"]), reason: Type.String() },
          closed,
        ),
      ]),
      accepted: Type.Array(
        Type.Object(
          {
            reference: Type.String(),
            explanation: Type.String(),
            title: Type.String(),
            blocksAcceptance: Type.Boolean(),
          },
          closed,
        ),
      ),
    },
    closed,
  ),
  Type.Object(
    { ...interrupted, status: Type.Literal("failed"), failureCode: Type.String() },
    closed,
  ),
  Type.Object({ ...interrupted, status: Type.Literal("timeout"), timeoutMs: count }, closed),
  Type.Object({ ...interrupted, status: Type.Literal("canceled") }, closed),
]);

const report = {
  kind: Type.Literal("review"),
  workspaceReceipt,
  results: Type.Array(result),
  followUpId: Type.Optional(Type.String()),
  verificationUnavailable: Type.Optional(Type.String()),
};
const running = Type.Array(Type.Object({ ...identity, status: Type.Literal("running") }, closed));
const collection = Type.Object(
  {
    ...report,
    batchId: Type.String(),
    complete: Type.Boolean(),
    pending: running,
    phase: Type.Enum(["running", "finalizing", "complete", "failed"]),
    error: Type.Optional(Type.String()),
    delivery: Type.Array(
      Type.Object(
        {
          taskId: Type.String(),
          status: Type.Enum(["new", "repeat"]),
        },
        closed,
      ),
    ),
  },
  closed,
);

const progress = Type.Object(
  {
    kind: Type.Literal("review-progress"),
    batchId: Type.Optional(Type.String()),
    tasks: Type.Array(
      Type.Object(
        {
          ...identity,
          status: Type.Enum(["waiting", "running", "completed", "failed", "canceled", "timeout"]),
        },
        closed,
      ),
    ),
  },
  closed,
);

const run = Type.Union([
  progress,
  Type.Object(
    {
      kind: Type.Literal("review-start"),
      secondOpinions: Type.Optional(
        Type.Array(
          Type.Object(
            {
              slot: Type.Integer({ minimum: 1 }),
              status: Type.Enum(["started", "failed", "aborted"] as const),
              batchId: Type.Optional(Type.String()),
              reason: Type.Optional(Type.String()),
            },
            closed,
          ),
        ),
      ),
      batchId: Type.String(),
      workspaceReceipt,
      tasks: running,
    },
    closed,
  ),
  Type.Object({ ...report, complete: Type.Literal(true) }, closed),
]);

/** Public Review data shared by both owners; never serialize private session details. */
export type ReviewOutput = Static<typeof run> | Static<typeof collection>;
/** Native schema for review_run, independent of which bundled runtime registers first. */
export const reviewRunOutputSchema: TSchema = run;
/** Review variants of the shared agent_result tool. */
export const reviewCollectionSchema: TSchema = Type.Union([progress, collection]);
