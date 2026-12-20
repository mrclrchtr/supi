import { truncateTail } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { View } from "../../session.ts";

export const outputSchema = Type.Object(
  {
    processId: Type.String(),
    status: Type.String({ enum: ["starting", "running", "succeeded", "failed", "error"] }),
    exit_code: Type.Optional(Type.Integer()),
    reason: Type.Optional(Type.String()),
    output: Type.String(),
    truncated: Type.Optional(Type.Boolean()),
    full_output_error: Type.Optional(Type.String()),
    full_output_path: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/** Put the outcome before the log even for empty output. */
export function processResult(view: View) {
  const outcome =
    "exit_code" in view
      ? ` exit_code=${view.exit_code}`
      : "reason" in view
        ? ` ${view.reason}`
        : "";
  const live = view.status === "starting" || view.status === "running";
  const preview = truncateTail(view.output, live ? { maxLines: 20 } : {});
  const text = `${view.processId} ${view.status}${outcome}${view.truncated || preview.truncated ? " [truncated]" : ""}\n${preview.content}`;
  return {
    content: [{ type: "text" as const, text }],
    structuredContent: { ...view },
    details: undefined,
    isError: view.status === "error" || view.status === "failed",
  };
}
