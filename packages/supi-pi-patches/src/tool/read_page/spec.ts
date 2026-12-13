import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readOnlyAnnotations, recoveryNamespace } from "../namespace.ts";
import { description } from "./guidance.ts";
import { pageResult, pageSchema } from "./result.ts";

const parameters = Type.Object(
  {
    path: Type.String(),
    offset: Type.Optional(Type.Integer({ minimum: 1 })),
    limit: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);

/** Delegate authorization, remote paths and I/O to the session's read tool. */
export const readPageSpec = {
  name: "read_page",
  label: "Read text page",
  exposure: "codemode",
  description,
  namespace: recoveryNamespace,
  annotations: readOnlyAnnotations,
  parameters,
  outputSchema: pageSchema,
  reachesTools: () => ["read"],
  // biome-ignore lint/complexity/useMaxParams: Pi ToolDefinition execute signature
  async execute(_id, { path, offset = 1, limit }, signal, _update, ctx) {
    // Pi reports truncation metadata only for its own caps, not for a caller's limit.
    const { result, isError } = await ctx.executeTool("read", { path, offset }, { signal });
    if (isError)
      throw new Error(result.content.find((block) => block.type === "text")?.text ?? "Read failed");
    return pageResult(result, offset, limit);
  },
} satisfies ToolDefinition<typeof parameters>;
