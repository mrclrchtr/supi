import { Type } from "typebox";

/** Pi validates the shape; parseLines checks relationships between fields. */
export const parameters = Type.Object(
  {
    processId: Type.String({ minLength: 1 }),
    wait: Type.Optional(Type.Boolean()),
    lines: Type.Optional(
      Type.Object(
        {
          last: Type.Optional(Type.Integer({ minimum: 0 })),
          from: Type.Optional(Type.Integer({ minimum: 1 })),
          to: Type.Optional(Type.Integer({ minimum: 1 })),
        },
        {
          additionalProperties: false,
          minProperties: 1,
          description: "last (0 for status only), or one-based from with optional inclusive to.",
        },
      ),
    ),
  },
  { additionalProperties: false },
);
