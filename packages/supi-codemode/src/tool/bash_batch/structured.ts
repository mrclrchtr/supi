import { Type } from "typebox";

const identity = { index: Type.Integer(), label: Type.Optional(Type.String()) };
const reasonSchema = Type.Union([
  Type.Literal("timeout"),
  Type.Literal("aborted"),
  Type.Literal("no_exit_code"),
  Type.Literal("other"),
]);

/** Each item describes the Bash outcome, not the success of the surrounding script. */
export const batchSchema = Type.Object({
  aborted: Type.Optional(Type.Literal(true)),
  results: Type.Array(
    Type.Union([
      Type.Object({
        ...identity,
        status: Type.Literal("executed"),
        exit_code: Type.Integer(),
        output: Type.Optional(Type.String()),
        clipped: Type.Optional(Type.Literal(true)),
        truncated: Type.Optional(Type.Boolean()),
        full_output_path: Type.Optional(Type.String()),
        full_output_error: Type.Optional(Type.String()),
        wall_time_seconds: Type.Optional(Type.Number()),
      }),
      Type.Object({ ...identity, status: Type.Literal("rejected") }),
      Type.Object({ ...identity, status: Type.Literal("failed"), reason: reasonSchema }),
    ]),
  ),
});

/** Native batch value delivered to scripts. */
export type Batch = import("typebox").Static<typeof batchSchema>;
