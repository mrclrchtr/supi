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
    output: Type.Optional(
      Type.Enum(["compact", "full"], {
        type: "string",
        description:
          "Full: up to 8 commands, 16384 UTF-16 units per command, 256 per label; 131072 output units split equally.",
      }),
    ),
    commands: Type.Array(Type.Union([Type.String(), command]), { minItems: 1 }),
  },
  { additionalProperties: false },
);
