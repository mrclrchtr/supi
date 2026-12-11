import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listAll: vi.fn(),
  parseSessionFile: vi.fn(),
  getActiveBranchEntries: vi.fn(),
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
  SessionManager: { listAll: mocks.listAll },
}));

vi.mock("@mrclrchtr/supi-core/session", () => ({
  getActiveBranchEntries: mocks.getActiveBranchEntries,
}));

vi.mock(import("../../../../src/cache/forensics/extract.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  parseSessionFile: mocks.parseSessionFile,
}));

import { runForensics } from "../../../../src/cache/forensics/forensics.ts";

function request(timestamp: number, hitRate: number, model = "fixture-model") {
  return {
    type: "message",
    message: {
      role: "assistant",
      model,
      provider: "fixture",
      timestamp,
      content: [],
      usage: { cacheRead: hitRate, cacheWrite: 0, input: 100 - hitRate },
    },
  };
}

beforeEach(() => {
  mocks.listAll.mockResolvedValue([
    { id: "session-1", path: "/session-1.jsonl", modified: new Date() },
  ]);
  mocks.parseSessionFile.mockResolvedValue([]);
});

describe("runForensics", () => {
  it("counts only positive drops at or above the breakdown threshold", async () => {
    mocks.getActiveBranchEntries.mockReturnValue([
      request(1000, 90),
      { type: "model_change", provider: "fixture", modelId: "other-model" },
      request(2000, 90, "other-model"),
      { type: "model_change", provider: "fixture", modelId: "fixture-model" },
      request(3000, 80),
      request(4000, 50),
    ]);

    const options = { pattern: "breakdown", since: "7d" } as const;
    const allDrops = await runForensics(options);
    expect(allDrops.breakdown).toMatchObject({ model_change: 1, unknown: 1 });

    const filtered = await runForensics({ ...options, minDrop: 30 });
    expect(filtered.breakdown).toMatchObject({ model_change: 0, unknown: 1 });
  });

  it("skips cache resets and counts the next comparable drop", async () => {
    mocks.getActiveBranchEntries.mockReturnValue([
      request(1000, 90),
      { type: "compaction" },
      request(2000, 50),
      request(3000, 90),
      { type: "branch_summary" },
      request(4000, 60),
      request(5000, 30),
    ]);

    const result = await runForensics({ pattern: "breakdown", since: "7d" });
    expect(result.breakdown).toMatchObject({ compaction: 0, branch_summary: 0, unknown: 1 });
  });

  it("limits list results and reports the omitted finding count", async () => {
    mocks.getActiveBranchEntries.mockReturnValue([
      request(1000, 90),
      request(2000, 10),
      request(3000, 5),
    ]);
    const result = await runForensics({
      pattern: "hotspots",
      since: "7d",
      maxFindings: 1,
      regressionThreshold: 0,
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings?.[0].drop).toBe(80);
    expect(result.findingsTotal).toBe(2);
    expect(result.findingsLimit).toBe(1);
  });
});
