import { expect, expectTypeOf, it } from "vitest";
import { type AssessmentResult, assessVerification } from "../../src/assessment.ts";
import type { ReviewFinding } from "../../src/types.ts";

const blocker: ReviewFinding = {
  title: "Off-page quantity ignored",
  description: "Pagination hides an invalid entry from validation.",
  blocksAcceptance: true,
  confidence: 1,
  effort: "small",
  impact: "high",
};
const criteriaCoverage = { status: "complete" } as const;
const coverage = { status: "complete", checked: "Validation", excluded: "Other screens" } as const;
const pending = {
  reference: "F1",
  finding: blocker,
  disposition: "unverified",
  explanation: "Missing caller evidence",
} as const;

it("requires a full review without losing known blockers or unresolved obligations", () => {
  const result = assessVerification({
    criteriaCoverage,
    coverage: { ...coverage, status: "unbounded", reason: "Unknown downstream consumers" },
    findings: [blocker],
    reconciliation: [pending],
  });
  expect(result.outcome).toBe("full_review_required");
  expect(result.findings).toEqual([blocker]);
  expect(result.reconciliation).toEqual([pending]);
});

it("prioritizes current blockers over evidence gaps, but not historical blockers", () => {
  const facts = { criteriaCoverage, coverage, reconciliation: [pending] };
  expect(assessVerification({ ...facts, findings: [blocker] }).outcome).toBe("issues");
  expect(assessVerification({ ...facts, findings: [] }).outcome).toBe("incomplete");
  const gap = {
    criteriaCoverage,
    coverage: { ...coverage, status: "incomplete", reason: "Missing dependency" },
    reconciliation: [],
  } as const;
  expect(assessVerification({ ...gap, findings: [] }).outcome).toBe("incomplete");
  expect(assessVerification({ ...gap, findings: [blocker] }).outcome).toBe("issues");
});

it("keeps authorized limitations distinct from fixes and never promotes verification to a verdict", () => {
  const accepted = {
    ...pending,
    disposition: "accepted",
    explanation: "The documented limit still applies",
    authorization: "User decision in the approved brief, section 2",
  } as const;
  const result = assessVerification({
    criteriaCoverage,
    coverage,
    findings: [{ ...blocker, blocksAcceptance: false }],
    reconciliation: [accepted],
  });
  expect(result.outcome).toBe("verified");
  expect(result.reconciliation).toEqual([accepted]);
  expectTypeOf({ ...result, verdict: "pass" as const }).not.toExtend<AssessmentResult>();
  expectTypeOf({
    assessment: "full",
    verdict: "pass",
    outcome: "verified",
  } as const).not.toExtend<AssessmentResult>();
});
