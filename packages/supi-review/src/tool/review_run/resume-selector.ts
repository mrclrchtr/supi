import { Type } from "typebox";
import { Value } from "typebox/value";
import { REVIEW_NONBLANK_PATTERN } from "../../review-limits.ts";
import type { ReviewTaskResult } from "../../types.ts";

/** Resume one interrupted inspection without changing its target or assignment. */
export const resumeTaskSchema = Type.Object(
  {
    resume: Type.Object(
      {
        resumeId: Type.String({
          minLength: 1,
          maxLength: 128,
          pattern: REVIEW_NONBLANK_PATTERN,
          description:
            "Resume reference from an interrupted review task. Use alone with optional mode, no target or overrides.",
        }),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

/** Enforce the single-task contract even for callers bypassing the provider. */
export function selectedResume(
  input: Record<string, unknown>,
  tasks: unknown[],
): string | undefined {
  for (const task of tasks) {
    if (!Value.Check(resumeTaskSchema, task)) continue;
    if (tasks.length !== 1 || Object.keys(input).some((key) => key !== "tasks" && key !== "mode"))
      throw new Error(
        "Resume one interrupted Review Task alone, without a target or other overrides.",
      );
    return task.resume.resumeId;
  }
  return undefined;
}

/** Only expose the opaque handle or a safe reason, never the saved inspection. */
export function resumeHint(result: ReviewTaskResult): string | undefined {
  if (result.status === "completed") return undefined;
  if (result.resumeId) {
    const condition = result.status === "canceled" ? "Only on explicit user request: " : "";
    return `${condition}Resume with review_run: ${JSON.stringify({ tasks: [{ resume: { resumeId: result.resumeId } }] })}`;
  }
  if (result.resumeUnavailable) return `Resume unavailable: ${result.resumeUnavailable}`;
  return undefined;
}
