import type {
  ReviewFindingReconciliation,
  ReviewObligation,
} from "../../src/reconciliation-types.ts";
import type {
  FindingEffort,
  FindingImpact,
  ReviewBatchDetails,
  ReviewFinding,
} from "../../src/types.ts";

/** Completed state review shared by the renderer tests and offline previews. */
export const stateReview: ReviewBatchDetails = {
  kind: "review-batch",
  snapshot: {
    requestedTarget: {},
    target: {
      fromCommit: "a".repeat(40),
      toCommit: "a".repeat(40),
      includeUncommittedChanges: true,
    },
    title: "Current filesystem",
    changes: [{ status: "M", path: "a.ts", additions: 2, deletions: 1 }],
    diffHash: "b".repeat(64),
    stats: { files: 1, additions: 2, deletions: 1 },
  },
  review: { tasks: [{ id: "state", instructions: "Check state.", mode: "state" }] },
  workspaceReceipt: {
    status: "verified",
    fromCommit: "a".repeat(40),
    toCommit: "a".repeat(40),
    includeUncommittedChanges: true,
    expectedWorkspaceHead: "a".repeat(40),
    observedWorkspaceHead: "a".repeat(40),
    expectedDiffHash: "b".repeat(64),
    observedDiffHash: "b".repeat(64),
    changedPathCount: 1,
  },
  results: [
    {
      status: "completed",
      taskId: "state",
      mode: "state",
      modelId: "provider/reviewer",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "max",
      packetHash: "c".repeat(64),
      verdict: "pass",
      findingCounts: {
        total: 0,
        blocking: 0,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 0 },
      },
      summary: "Clean.",
      findings: [],
      criteriaCoverage: { status: "complete" },
    },
  ],
};

/** Overrides accepted by the shared finding fixture. */
export interface FindingOverrides {
  description?: string;
  blocksAcceptance?: boolean;
  impact?: FindingImpact;
  effort?: FindingEffort;
  confidence?: number;
  location?: { path: string; startLine: number; endLine?: number };
}

/** Build a complete ReviewFinding with stable test defaults. */
export function finding(title: string, overrides: FindingOverrides = {}): ReviewFinding {
  const result: ReviewFinding = {
    title,
    description: overrides.description ?? `${title} description.`,
    blocksAcceptance: overrides.blocksAcceptance ?? false,
    impact: overrides.impact ?? "medium",
    effort: overrides.effort ?? "small",
    confidence: overrides.confidence ?? 0.8,
  };
  if (overrides.location) {
    result.location = {
      path: overrides.location.path,
      startLine: overrides.location.startLine,
      endLine: overrides.location.endLine ?? overrides.location.startLine,
    };
  }
  return result;
}

/** Narrow a test result to its completed variant. */
export function completedResult(result: ReviewBatchDetails["results"][number] | undefined) {
  if (result?.status !== "completed" || result.assessment === "verification")
    throw new Error("Missing full assessment.");
  return result;
}

/** Dispositions and carried obligations shared by report and TUI fixture results. */
export function followUpReconciliation(): {
  reconciliation: ReviewFindingReconciliation[];
  obligations: ReviewObligation[];
} {
  return {
    reconciliation: [
      {
        reference: "F1",
        disposition: "open",
        explanation: "Still missing after the move.",
        currentFinding: 1,
        finding: finding("Moved issue", { blocksAcceptance: true }),
      },
      {
        reference: "F2",
        disposition: "resolved",
        explanation: "Verified the fix.",
        finding: finding("Old issue"),
      },
      {
        reference: "F3",
        disposition: "not_applicable",
        explanation: "The flagged code was removed.",
        finding: finding("Removed issue"),
      },
      {
        reference: "F4",
        disposition: "unverified",
        explanation: "The generated artifact is unavailable.",
        finding: finding("Unverified issue"),
      },
    ],
    obligations: [
      {
        reference: "F4",
        finding: finding("Unverified issue"),
        explanation: "The generated artifact is unavailable.",
      },
    ],
  };
}

/** Find the rendered line carrying every given fact without pinning its separators. */
export function containingLine(output: string, ...facts: string[]): string {
  const line = output
    .split("\n")
    .find((candidate) => facts.every((fact) => candidate.includes(fact)));
  if (!line) throw new Error(`Missing rendered line containing: ${facts.join(", ")}`);
  return line;
}
