import { Type } from "typebox";

const closed = { additionalProperties: false };
const terminal = [
  Type.Literal("completed"),
  Type.Literal("failed"),
  Type.Literal("canceled"),
  Type.Literal("timeout"),
];
const task = {
  taskId: Type.String(),
  profileId: Type.String(),
  conversationId: Type.String(),
  turns: Type.Integer(),
  toolUses: Type.Integer(),
};
const progress = Type.Object(
  {
    ...task,
    status: Type.Union([
      Type.Literal("starting"),
      Type.Literal("running"),
      Type.Literal("stopping"),
      ...terminal,
    ]),
  },
  closed,
);
const result = Type.Object(
  {
    ...task,
    status: Type.Union(terminal),
    finalText: Type.Optional(Type.String()),
    modelTruncated: Type.Boolean(),
    failureCode: Type.Optional(Type.String()),
    failureSummary: Type.Optional(Type.String()),
    workingDirectory: Type.Optional(Type.String()),
    sharedWorktree: Type.Optional(Type.Boolean()),
    createdWorktree: Type.Optional(
      Type.Object(
        { branch: Type.String(), baseCommit: Type.String(), parentUncommitted: Type.Boolean() },
        closed,
      ),
    ),
  },
  closed,
);

/** Public Delegation Batch updates and collections returned by agent_result. */
export const delegationResultSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal("delegation-progress"),
      batchId: Type.String(),
      completedCount: Type.Integer(),
      totalCount: Type.Integer(),
      tasks: Type.Array(progress),
    },
    closed,
  ),
  Type.Object(
    {
      kind: Type.Literal("delegation"),
      batchId: Type.String(),
      complete: Type.Boolean(),
      alreadyCollected: Type.Boolean(),
      pending: Type.Array(progress),
      tasks: Type.Array(result),
    },
    closed,
  ),
]);
