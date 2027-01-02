import { validateToolArguments } from "@earendil-works/pi-ai";
import { convertResponsesTools } from "@earendil-works/pi-ai/api/openai-responses-shared";
import { describe, expect, it } from "vitest";
import { createReviewSubmissionTool } from "../../src/tool/review_run/child-tools.ts";
import { finding } from "../helpers/review-fixtures.ts";
import { submissionArguments } from "../helpers/submission-arguments.ts";

const targets = [{ reference: "F1", finding: finding("Old bug"), carried: false }];
const accepted = [
  {
    reference: "F2",
    finding: finding("Known limitation"),
    disposition: "accepted" as const,
    explanation: "Outside the release scope.",
    authorization: "Owner accepted the limitation.",
  },
];

describe.each([true, false])("Responses strict support: %s", (strict) => {
  it.each(["fresh", "follow-up", "reassessment"])(
    "accepts clean and non-empty %s submissions",
    async (mode) => {
      const reconciliation =
        mode === "fresh"
          ? undefined
          : { targets, accepted: mode === "reassessment" ? accepted : [] };
      for (const findings of [[], [finding("New bug")]]) {
        const tool = createReviewSubmissionTool({}, undefined, { reconciliation });
        const args = submissionArguments(tool, strict, {
          summary: "Checked the change.",
          findings: findings.map((item) => (strict ? { ...item, location: null } : item)),
          criteriaCoverage: { status: "complete", ...(strict && { reason: null }) },
          ...(reconciliation && {
            reconciliation: [
              {
                reference: "F1",
                disposition: "resolved",
                explanation: "Fix verified.",
                ...(strict && { currentFinding: null, authorization: null, unchanged: null }),
              },
            ],
          }),
          ...(strict && { coverage: null, reopened: null, blockerLinks: null }),
          ...(strict && !reconciliation && { reconciliation: null }),
        });
        const result = await tool.execute("submit", args, undefined, undefined, {} as never);
        expect(result.details).toMatchObject({
          findings,
          criteriaCoverage: { status: "complete" },
        });
      }
    },
  );
});

it("allows full review text even when a constrained decoder matches the entire string", () => {
  const [wire] = convertResponsesTools([createReviewSubmissionTool({})], {
    supportsStrictMode: true,
  });
  if (wire?.type !== "function" || !wire.parameters) throw new Error("Missing function schema");
  type TextField = { pattern: string };
  const { summary, findings, criteriaCoverage } = wire.parameters.properties as {
    summary: TextField;
    findings: { items: { properties: { title: TextField; description: TextField } } };
    criteriaCoverage: { properties: { reason: { anyOf: [TextField, { type: "null" }] } } };
  };
  const { title, description } = findings.items.properties;
  for (const field of [summary, title, description, criteriaCoverage.properties.reason.anyOf[0]]) {
    const fullMatch = new RegExp(`^(?:${field.pattern})$`, "u");
    expect(fullMatch.test("Checked both paths.\nNo findings.")).toBe(true);
    expect(fullMatch.test("OK")).toBe(true);
    expect(fullMatch.test(" \n\t")).toBe(false);
  }
});

it("rejects malformed findings and missing coverage before execution", () => {
  const tool = createReviewSubmissionTool({});
  const parse = (args: Record<string, unknown>) =>
    validateToolArguments(tool, {
      type: "toolCall",
      id: "submit",
      name: tool.name,
      arguments: { summary: "Checked.", ...args },
    });
  for (const findings of ["text", JSON.stringify([finding("Bug")]), ["text"]]) {
    expect(() => parse({ findings, criteriaCoverage: { status: "complete" } })).toThrow(
      /^\s*- findings\b/m,
    );
  }
  expect(() => parse({ findings: [] })).toThrow(/criteriaCoverage/);
});
