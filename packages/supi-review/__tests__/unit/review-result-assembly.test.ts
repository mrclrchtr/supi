import { describe, expect, it } from "vitest";
import type { ReviewCriteriaIdentity } from "../../src/criteria-types.ts";
import type { ReviewRunCapture } from "../../src/tool/review_run/checkpoint-types.ts";
import { buildRunResult, type CompletedReviewOutcome } from "../../src/tool/review_run/result.ts";
import type { ReviewTaskResult } from "../../src/types.ts";

const task = { id: "state", mode: "state" as const, instructions: "Review state." };
const result: ReviewTaskResult = {
  status: "completed",
  taskId: "state",
  mode: "state",
  modelId: "provider/model",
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
};
const otherTask = { id: "other", mode: "state" as const, instructions: "Review other state." };
const otherResult: ReviewTaskResult = { ...result, taskId: "other", summary: "Other clean." };
const details = {
  kind: "review-batch" as const,
  snapshot: {
    requestedTarget: {},
    target: { toCommit: "a".repeat(40), includeUncommittedChanges: true },
    title: "Current filesystem",
    changes: [],
    diffHash: "b".repeat(64),
    stats: { files: 0, additions: 0, deletions: 0 },
  },
  review: { tasks: [task] },
  workspaceReceipt: {
    status: "verified" as const,
    toCommit: "a".repeat(40),
    includeUncommittedChanges: true,
    expectedWorkspaceHead: "a".repeat(40),
    observedWorkspaceHead: "a".repeat(40),
    expectedDiffHash: "b".repeat(64),
    observedDiffHash: "b".repeat(64),
    changedPathCount: 0,
  },
  results: [result],
};
const outcome: CompletedReviewOutcome = { kind: "completed", details };
const mixedOutcome: CompletedReviewOutcome = {
  kind: "completed",
  details: { ...details, review: { tasks: [task, otherTask] }, results: [result, otherResult] },
};
const criteriaIdentity: ReviewCriteriaIdentity = {
  packaged: [],
  files: [],
  instructionFiles: { indexed: [], deleted: [] },
};
const prepared = {
  repositoryRoot: "/repo",
  requestedTarget: {},
  resolvedTarget: { toCommit: "a".repeat(40), includeUncommittedChanges: true },
  diffHash: details.snapshot.diffHash,
  matchesCommit: true,
  criteriaDigests: new Map([["state", "d".repeat(64)]]),
  criteriaIdentities: new Map([["state", criteriaIdentity]]),
};
const mixedPrepared = {
  ...prepared,
  criteriaDigests: new Map([
    ["state", "d".repeat(64)],
    ["other", "e".repeat(64)],
  ]),
  criteriaIdentities: new Map([
    ["state", criteriaIdentity],
    ["other", criteriaIdentity],
  ]),
};
const context = {
  entries: [
    {
      type: "message" as const,
      id: "saved",
      parentId: null,
      timestamp: "2026-01-01T00:00:00.000Z",
      message: { role: "user" as const, content: "Review state.", timestamp: 1 },
    },
  ],
  leafId: "saved",
};

function build(capture: ReviewRunCapture, source = outcome) {
  return buildRunResult(source, "ask", "/repo", { checkpoints: { capture } });
}

describe("buildRunResult checkpoint assembly", () => {
  it("rejects a missing preparation capture explicitly", () => {
    expect(() => build({})).toThrow(/Missing Review preparation capture/i);
  });

  it("preserves a completed report without a reference when context capture is missing", () => {
    const built = build({ prepared });
    const stored = built.details.results[0];
    expect(stored).toMatchObject({
      status: "completed",
      taskId: "state",
      summary: "Clean.",
      checkpointUnavailable: "missing-context",
    });
    expect(stored?.conversationId).toBeUndefined();
    expect(stored?.checkpoint).toBeUndefined();
    expect(built.content[0]?.type === "text" ? built.content[0].text : "").toContain("Clean.");
  });

  it("keeps sibling checkpoints when one completed task lacks captured context", () => {
    const built = build(
      { prepared: mixedPrepared, taskContexts: new Map([["other", context]]) },
      mixedOutcome,
    );
    const [stateResult, otherResultStored] = built.details.results;
    expect(stateResult).toMatchObject({
      status: "completed",
      checkpointUnavailable: "missing-context",
    });
    expect(stateResult?.conversationId).toBeUndefined();
    expect(stateResult?.checkpoint).toBeUndefined();
    expect(otherResultStored).toMatchObject({
      status: "completed",
      conversationId: expect.stringMatching(/^review-/),
      checkpoint: { parentCheckpointId: null },
    });
    const report = built.content[0]?.type === "text" ? built.content[0].text : "";
    expect(report).toContain("Clean.");
    expect(report).toContain("Other clean.");
  });

  it("treats an empty context delta as an explicit unavailable checkpoint", () => {
    const built = build({
      prepared,
      taskContexts: new Map([["state", { entries: [], leafId: null }]]),
    });
    const stored = built.details.results[0];
    expect(stored).toMatchObject({ status: "completed", checkpointUnavailable: "empty-delta" });
    expect(stored?.conversationId).toBeUndefined();
    expect(stored?.checkpoint).toBeUndefined();
  });

  it("rejects a missing criteria identity capture explicitly", () => {
    expect(() =>
      build({
        prepared: { ...prepared, criteriaIdentities: new Map() },
        taskContexts: new Map([["state", context]]),
      }),
    ).toThrow(/Missing Review Criteria identity/i);
  });
});
