import { Type } from "typebox";

const command = Type.Object(
  {
    command: Type.String(),
    timeout: Type.Optional(Type.Number()),
    label: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/** Keep timeout validation per command in Bash instead of rejecting an entire batch. */
export const parameters = Type.Object(
  {
    commands: Type.Array(Type.Union([Type.String(), command]), { minItems: 1 }),
  },
  { additionalProperties: false },
);
