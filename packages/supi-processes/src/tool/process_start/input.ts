import { type Static, Type } from "typebox";

/** Pi's local Bash backend uses a signed 32-bit millisecond timer. */
export const maxTimeoutSeconds = 2_147_483_647 / 1000;

const pattern = Type.String({ minLength: 1, maxLength: 512 });

/** Match a literal or RE2 search on one line of live Bash output. */
export const notifyOn = Type.Array(
  Type.Object(
    {
      text: Type.Optional(pattern),
      regex: Type.Optional(pattern),
      repeat: Type.Optional(Type.Boolean()),
    },
    {
      additionalProperties: false,
      description: "Exactly one of text or regex; repeat defaults to false.",
    },
  ),
  { maxItems: 8 },
);

/** Strict process_start input schema. */
export const parameters = Type.Object(
  {
    notifyOn: Type.Optional(notifyOn),
    command: Type.String({ pattern: /^\s*\S[\s\S]*$/.source }),
    label: Type.Optional(Type.String()),
    // Match Pi Bash: seconds are a duration, including fractional seconds, not a count.
    timeout: Type.Optional(
      Type.Number({
        exclusiveMinimum: 0,
        maximum: maxTimeoutSeconds,
        description: "Bash timeout in seconds",
      }),
    ),
  },
  { additionalProperties: false },
);

/** Validated process_start arguments. */
export type StartRequest = Static<typeof parameters>;
