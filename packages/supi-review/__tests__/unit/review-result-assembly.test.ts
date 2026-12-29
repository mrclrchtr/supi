import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MAX_BYTES } from "@earendil-works/pi-coding-agent";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { describe, expect, it, vi } from "vitest";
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
  snapshot: {
    target: details.snapshot.target,
    diffHash: details.snapshot.diffHash,
    matchesCommit: true,
  },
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

it.each(["foreground", "background"])(
  "indexes every original finding in compact %s delivery",
  (mode) => {
    function finding(title: string, line: number, blocksAcceptance = true) {
      return {
        title,
        blocksAcceptance,
        impact: "high" as const,
        effort: "small" as const,
        confidence: 1,
        description: `Evidence for ${title}\n${"Überprüfung ".repeat(120)}\nEnd ${title}`,
        ...(line ? { location: { path: "src/a.ts", startLine: line, endLine: line } } : {}),
      };
    }
    const findings = [finding("Minor", 1, false), finding("Mismatch", 7), finding("Cleanup", 3)];
    const sibling = finding("Wrong phase", 7);
    const unlocated = finding("No source", 0);
    const built = buildRunResult(
      {
        kind: "completed",
        details: {
          ...mixedOutcome.details,
          results: [
            {
              ...result,
              verdict: "issues",
              findings,
              findingCounts: {
                total: 3,
                blocking: 2,
                nonBlocking: 1,
                byImpact: { high: 3, medium: 0, low: 0 },
              },
            },
            {
              ...otherResult,
              verdict: "issues",
              findings: [unlocated, sibling],
              criteriaCoverage: { status: "incomplete", reason: "Missing migration" },
              findingCounts: {
                total: 2,
                blocking: 2,
                nonBlocking: 0,
                byImpact: { high: 2, medium: 0, low: 0 },
              },
            },
          ],
        },
      },
      "verify-and-fix",
      "/repo",
      mode === "foreground" ? {} : { collection: { batchId: "batch", delivery: [] } },
    );
    const report = built.content[0]?.type === "text" ? built.content[0].text : "";
    expect(report).toContain("Missing migration");
    expect(report).not.toContain("Evidence for");
    expect(report).not.toContain("Other clean.");
    const path = built.details.output.fullOutputPath ?? "";
    const full = readFileSync(path, "utf8");
    expect(report).toContain(path);
    expect(Buffer.byteLength(report)).toBeLessThan(Buffer.byteLength(full));
    const rows = [...report.matchAll(/\[([\w-]+#\d+)\].*offset=(\d+) limit=(\d+)/g)];
    expect(rows.map((row) => row[1])).toEqual([
      "state#2",
      "state#1",
      "other#1",
      "other#0",
      "state#0",
    ]);
    for (const [i, row] of rows.entries()) {
      const item = [findings[2], findings[1], sibling, unlocated, findings[0]][i]!;
      const start = Number(row[2]) - 1;
      const excerpt = full
        .split("\n")
        .slice(start, start + Number(row[3]))
        .join("\n");
      expect(excerpt).toContain(item.description);
      expect(excerpt.match(/Evidence for/g)).toHaveLength(1);
    }
    expect(built.structuredContent).toMatchObject({
      results: [{ findings }, { findings: [unlocated, sibling] }],
    });
  },
);

it("previews optional Standards advice and links the full summary without requesting a fix", () => {
  const advice = "Optional judgement call: possible Primitive Obsession in report.ts:12.";
  const summary = `${advice}\n${"Other observations. ".repeat(20)}\nThe null sentinel is documented.`;
  const standards = { id: "quality", mode: "change" as const, profile: "standards" };
  const built = buildRunResult(
    {
      kind: "completed",
      details: {
        ...details,
        review: { tasks: [standards] },
        results: [{ ...result, taskId: standards.id, mode: standards.mode, summary }],
      },
    },
    "verify-and-fix",
    "/repo",
  );
  const report = built.content[0]?.type === "text" ? built.content[0].text : "";
  expect(report).toContain(advice);
  expect(report).not.toContain("The null sentinel is documented.");
  expect(report).not.toContain("Post-Review Policy");
  const range = report.match(/offset=(\d+) limit=(\d+)/);
  expect(range).not.toBeNull();
  const start = Number(range?.[1]) - 1;
  const full = readFileSync(built.details.output.fullOutputPath ?? "", "utf8");
  expect(
    full
      .split("\n")
      .slice(start, start + Number(range?.[2]))
      .join("\n"),
  ).toBe(summary);
});

it("keeps the file accessible and discloses an oversized index even without findings", () => {
  const paths = Array.from({ length: 600 }, (_, i) => `src/${"長".repeat(40)}/${i}.ts`);
  const built = buildRunResult(
    { kind: "completed", details: { ...details, scope: { paths } } },
    "ask",
    "/repo",
  );
  const report = built.content[0]?.type === "text" ? built.content[0].text : "";
  expect(Buffer.byteLength(report)).toBeLessThanOrEqual(DEFAULT_MAX_BYTES);
  expect(report).toContain("Index truncated");
  const path = built.details.output.fullOutputPath ?? "";
  expect(report).toContain(path);
  expect(readFileSync(path, "utf8")).toContain(paths.at(-1));
});

it("falls back to the full inline report if a short report cannot be saved", () => {
  configureDebugRegistry({ enabled: true });
  vi.stubEnv("TMPDIR", join(tmpdir(), `missing-${process.pid}`, "deeper"));
  try {
    const built = buildRunResult(outcome, "ask", "/repo");
    const report = built.content[0]?.type === "text" ? built.content[0].text : "";
    expect(report).toContain("Clean.");
    expect(built.details.output.fullOutputPath).toBeUndefined();
    expect(built.details.output.truncated).toBe(false);
    expect(
      getDebugEvents({ source: "supi-review", category: "review-report" }).events,
    ).toMatchObject([{ level: "warning", data: { errorCode: "ENOENT" } }]);
  } finally {
    resetDebugRegistry();
    vi.unstubAllEnvs();
  }
});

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
    expect(readFileSync(built.details.output.fullOutputPath ?? "", "utf8")).toContain("Clean.");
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
    const report = readFileSync(built.details.output.fullOutputPath ?? "", "utf8");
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
