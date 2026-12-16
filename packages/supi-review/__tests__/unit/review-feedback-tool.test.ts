import { Value } from "typebox/value";
import { describe, expect, it, vi } from "vitest";
import { FINDING_CORRECTNESS, FINDING_RELEVANCE } from "../../src/feedback/records.ts";
import { executeReviewFeedback } from "../../src/tool/review_feedback/execute.ts";
import { reviewFeedbackParameters } from "../../src/tool/review_feedback/input.ts";
import { reviewFeedbackSpec } from "../../src/tool/review_feedback/spec.ts";
import { reviewFeedbackOutputSchema } from "../../src/tool/review_feedback/structured.ts";

describe("review_feedback tool schema", () => {
  it("keeps the provider wire schema object-rooted and closed at every level", () => {
    const schema = JSON.parse(JSON.stringify(reviewFeedbackSpec.parameters)) as {
      type?: string;
      additionalProperties?: unknown;
      required?: string[];
      properties?: Record<string, Record<string, unknown>>;
    };
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(JSON.stringify(schema)).not.toContain('"~');
    expect(schema.properties?.executionId).toBeDefined();
    const assessments = schema.properties?.assessments as {
      type?: string;
      items?: {
        additionalProperties?: unknown;
        properties?: Record<string, Record<string, unknown>>;
      };
    };
    expect(assessments.type).toBe("array");
    expect(assessments.items?.additionalProperties).toBe(false);
    expect(assessments.items?.properties?.correctness?.enum).toEqual([...FINDING_CORRECTNESS]);
    expect(assessments.items?.properties?.relevance?.enum).toEqual([...FINDING_RELEVANCE]);
    const duplicateOf = assessments.items?.properties?.duplicateOf as {
      additionalProperties?: unknown;
    };
    expect(duplicateOf.additionalProperties).toBe(false);
    expect(Value.Check(reviewFeedbackParameters, { executionId: "id", assessments: [] })).toBe(
      true,
    );
    expect(
      Value.Check(reviewFeedbackParameters, {
        executionId: "id",
        assessments: [
          {
            taskId: "alpha",
            findingPosition: 0,
            correctness: "confirmed",
            relevance: "relevant",
            duplicateOf: { taskId: "beta", findingPosition: 1 },
          },
        ],
      }),
    ).toBe(true);
    expect(
      Value.Check(reviewFeedbackParameters, {
        executionId: "id",
        assessments: [
          { taskId: "alpha", findingPosition: 0, correctness: "maybe", relevance: "relevant" },
        ],
      }),
    ).toBe(false);
  });

  it("declares complete annotations and a closed structured output schema", () => {
    expect(reviewFeedbackSpec.name).toBe("review_feedback");
    expect(reviewFeedbackSpec.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    const outputSchema = JSON.parse(JSON.stringify(reviewFeedbackOutputSchema)) as {
      type?: string;
      additionalProperties?: unknown;
    };
    expect(outputSchema.type).toBe("object");
    expect(outputSchema.additionalProperties).toBe(false);
    expect(JSON.stringify(outputSchema)).not.toContain('"~');
    expect(
      Value.Check(reviewFeedbackOutputSchema, {
        executionId: "id",
        outcome: "recorded",
        recorded: [],
        rejected: [],
        missing: [],
      }),
    ).toBe(true);
  });

  it("rejects schema-invalid input before touching session state", async () => {
    const appendEntry = vi.fn();
    const execute = executeReviewFeedback({
      sessionId: () => "session",
      branch: () => [],
      appendEntry,
    });
    await expect(
      execute("call", { executionId: "id", assessments: [{ taskId: "alpha" }] }),
    ).rejects.toThrow("Invalid review feedback input.");
    expect(appendEntry).not.toHaveBeenCalled();
  });
});
