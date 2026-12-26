import { Value } from "typebox/value";
import { describe, expect, it, vi } from "vitest";
import { FINDING_CORRECTNESS, FINDING_RELEVANCE } from "../../src/feedback/records.ts";
import { executeReviewFeedback } from "../../src/tool/review_feedback/execute.ts";
import { reviewFeedbackParameters } from "../../src/tool/review_feedback/input.ts";
import { renderFeedbackCall, renderFeedbackResult } from "../../src/tool/review_feedback/render.ts";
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
    expect(reviewFeedbackSpec).toMatchObject({
      exposure: "model-only",
      executionMode: "sequential",
      defaultActive: false,
    });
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

const theme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as unknown as import("@earendil-works/pi-coding-agent").Theme;

function rendered(component: { render(width: number): readonly string[] }): string {
  return component.render(200).join("\n");
}

function renderedLines(component: { render(width: number): readonly string[] }): readonly string[] {
  return component.render(200);
}

describe("review_feedback TUI", () => {
  const details = {
    kind: "review-feedback" as const,
    executionId: "review-execution",
    outcome: "recorded" as const,
    recorded: [
      {
        taskId: "alpha",
        findingPosition: 0,
        correctness: "confirmed" as const,
        relevance: "relevant" as const,
      },
      {
        taskId: "beta",
        findingPosition: 1,
        correctness: "unverified" as const,
        relevance: "unknown" as const,
        duplicateOf: { taskId: "alpha", findingPosition: 0 },
      },
    ],
    rejected: [],
    missing: [{ taskId: "alpha", findingPosition: 1 }],
  };

  it("identifies a cross-Review duplicate even when both local addresses match", () => {
    const recorded = [
      {
        ...details.recorded[0],
        duplicateOf: { executionId: "other", taskId: "alpha", findingPosition: 0 },
      },
    ];
    const expanded = rendered(
      renderFeedbackResult(
        { details: { ...details, recorded } },
        { expanded: true, isPartial: false },
        theme,
      ),
    );
    expect(expanded).toMatch(/duplicate of .*other.*alpha#0/);
  });

  it("renders compact call and result summaries with expanded finding references", () => {
    const executionId = "abcdef01-2345-4678-9101-234567890123";
    const args = { executionId, assessments: [{}, {}] };
    expect(rendered(renderFeedbackCall(args, theme))).toContain(
      "Review Feedback abcdef01 — 2 assessments",
    );
    expect(rendered(renderFeedbackCall(args, theme, { expanded: true }))).toContain(executionId);

    const collapsed = rendered(
      renderFeedbackResult({ content: [], details }, { expanded: false, isPartial: false }, theme),
    );
    expect(collapsed).toContain("Recorded 2 Finding Assessments for Review review-execution");
    expect(collapsed).toContain("missing 1");

    const expandedLines = renderedLines(
      renderFeedbackResult({ content: [], details }, { expanded: true, isPartial: false }, theme),
    );
    const alphaLine = expandedLines.find(
      (line) => line.includes("alpha#0") && line.includes("confirmed"),
    );
    expect(alphaLine).toBeDefined();
    expect(alphaLine).toContain("relevant");
    const betaLine = expandedLines.find(
      (line) => line.includes("beta#1") && line.includes("unverified"),
    );
    expect(betaLine).toBeDefined();
    expect(betaLine).toContain("unknown");
    expect(betaLine).toContain("alpha#0");
    const missingLine = expandedLines.find(
      (line) => line.includes("alpha#1") && line.includes("missing"),
    );
    expect(missingLine).toBeDefined();
  });

  it("shows structured unavailable and rejected facts instead of a generic failure", () => {
    const invalid = {
      kind: "review-feedback" as const,
      executionId: "review-execution",
      outcome: "invalid" as const,
      recorded: [
        {
          taskId: "alpha",
          findingPosition: 0,
          correctness: "confirmed" as const,
          relevance: "relevant" as const,
        },
      ],
      rejected: [
        {
          taskId: "alpha",
          findingPosition: 1,
          field: "duplicateOf" as const,
          reason: "foreign" as const,
        },
      ],
      missing: [{ taskId: "alpha", findingPosition: 2 }],
    };
    const invalidCollapsed = rendered(
      renderFeedbackResult(
        { content: [], details: invalid },
        { expanded: false, isPartial: false },
        theme,
        { isError: true },
      ),
    );
    expect(invalidCollapsed).toContain("review-execution");
    expect(invalidCollapsed).toContain("Recorded 1");
    expect(invalidCollapsed).toContain("rejected 1");
    expect(invalidCollapsed).not.toContain("review_feedback failed");
    const invalidLines = renderedLines(
      renderFeedbackResult(
        { content: [], details: invalid },
        { expanded: true, isPartial: false },
        theme,
        { isError: true },
      ),
    );
    const recordedLine = invalidLines.find(
      (line) => line.includes("alpha#0") && line.includes("confirmed"),
    );
    expect(recordedLine).toContain("relevant");
    const rejectedLine = invalidLines.find(
      (line) => line.includes("alpha#1") && line.includes("duplicateOf"),
    );
    expect(rejectedLine).toContain("foreign");
    const missingLine = invalidLines.find((line) => line.includes("alpha#2"));
    expect(missingLine).toContain("missing");

    const unavailable = {
      kind: "review-feedback" as const,
      executionId: "review-execution",
      outcome: "unavailable" as const,
      recorded: [],
      rejected: [],
      missing: [],
      unavailableReason: "report-incomplete" as const,
    };
    const unavailableCollapsed = rendered(
      renderFeedbackResult(
        { content: [], details: unavailable },
        { expanded: false, isPartial: false },
        theme,
        { isError: true },
      ),
    );
    expect(unavailableCollapsed).toContain("review-execution");
    expect(unavailableCollapsed).toContain("report-incomplete");
    expect(unavailableCollapsed).not.toContain("Recorded 0");
    expect(unavailableCollapsed).not.toContain("review_feedback failed");
    const unavailableExpanded = rendered(
      renderFeedbackResult(
        { content: [], details: unavailable },
        { expanded: true, isPartial: false },
        theme,
        { isError: true },
      ),
    );
    expect(unavailableExpanded).toContain("report-incomplete");
    expect(unavailableExpanded).not.toContain("review_feedback failed");
  });

  it("renders partial and generic error states", () => {
    expect(
      rendered(
        renderFeedbackResult({ content: [], details }, { expanded: false, isPartial: true }, theme),
      ),
    ).toContain("Recording Finding Assessments");
    expect(
      rendered(
        renderFeedbackResult(
          { content: [], details: undefined },
          { expanded: false, isPartial: false },
          theme,
          { isError: true },
        ),
      ),
    ).toContain("review_feedback failed");
    expect(
      rendered(
        renderFeedbackResult(
          { content: [], details: { kind: "other" } },
          { expanded: false, isPartial: false },
          theme,
        ),
      ),
    ).toContain("review_feedback failed");
  });
});
