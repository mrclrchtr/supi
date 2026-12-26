import { describe, expect, it } from "vitest";
import { checkComparisonLink, comparisonMembers } from "../../src/comparison/members.ts";
import {
  REVIEW_PILOT_FROZEN_ENTRY_TYPE,
  type ReviewPilotCompletionRecord,
  type ReviewPilotStartRecord,
} from "../../src/pilot/records.ts";
import { pilotEntry, pilotReviewRecords, pilotTaskObservation } from "../helpers/review-pilot.ts";

const evidence = { fromCommit: "a".repeat(40), toCommit: "b".repeat(40), diffHash: "c".repeat(64) };
const owner = { role: "primary", workload: "committed-change", sessionId: "owner" } as const;

function primary(
  changes: Partial<ReviewPilotCompletionRecord> = {},
  delivery: "foreground" | "background" = "foreground",
) {
  const [start, completion] = pilotReviewRecords({
    executionId: "primary",
    delivery,
    startedAt: "2026-12-01T00:00:00Z",
    tasks: [pilotTaskObservation({ taskId: "review", profile: null })],
  });
  return {
    start: pilotEntry({ ...start, ...owner }),
    frozen: {
      type: "custom",
      customType: REVIEW_PILOT_FROZEN_ENTRY_TYPE,
      data: { version: 1, executionId: "primary", evidence },
    },
    completion: pilotEntry({ ...completion, ...owner, evidence, ...changes }),
  };
}

const [extra] = pilotReviewRecords({
  executionId: "extra",
  startedAt: "2026-12-01T00:01:00Z",
  tasks: [pilotTaskObservation({ taskId: "review", profile: null })],
});
const request: ReviewPilotStartRecord = {
  ...extra,
  role: "additional",
  slot: 1,
  sessionId: "owner",
  requestedPrimaryExecutionId: "primary",
};
const link = (branch: unknown[]) => checkComparisonLink(branch, request, evidence);
const isMember = (branch: unknown[]) => comparisonMembers(branch).members.has("primary");

describe("Review Comparison membership", () => {
  it("links to a primary that is still running once its evidence is frozen", () => {
    const { start, frozen } = primary();
    expect(link([start])).toBe("ineligible");
    expect(link([start, frozen])).toBe("ok");
  });

  it("does not accept an empty frozen record as proof for a new link", () => {
    const { start, frozen, completion } = primary();
    const empty = { ...frozen, data: { version: 1, executionId: "primary" } };
    expect(link([start, empty, completion])).toBe("ineligible");
  });

  it("does not infer collection from an unrelated JSONL property", () => {
    const entry = { collectedExecutionId: "primary" };
    const { start, completion } = primary({}, "background");
    const result = comparisonMembers([start, completion, entry]);
    expect(result.pending.has("primary")).toBe(true);
    expect(result.members.has("primary")).toBe(false);
  });

  it("accepts older completions as members but never as the anchor of a new link", () => {
    const { start, completion } = primary();
    expect(isMember([start, completion])).toBe(true);
    expect(link([start, completion])).toBe("ineligible");
  });

  it.each([
    ["another workload", { workload: "working-tree" as const }],
    ["another session", { sessionId: "copy" }],
    ["another change", { evidence: { ...evidence, diffHash: "d".repeat(64) } }],
  ])("rejects a primary whose completion belongs to %s", (_label, changes) => {
    const { start, frozen, completion } = primary(changes);
    const branch = [start, frozen, completion];
    expect(isMember(branch)).toBe(false);
    expect(link(branch)).toBe("ineligible");
  });
});
