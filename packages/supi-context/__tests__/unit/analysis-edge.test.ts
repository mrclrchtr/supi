import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFns = vi.hoisted(() => ({
  buildSessionContext: vi.fn(),
  estimateTokens: vi.fn(() => 0),
  getLatestCompactionEntry: vi.fn(),
  getCompactionEnabled: vi.fn(() => true),
  getCompactionReserveTokens: vi.fn(() => 16384),
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
  buildSessionContext: mockFns.buildSessionContext,
  estimateTokens: mockFns.estimateTokens,
  getLatestCompactionEntry: mockFns.getLatestCompactionEntry,
  SettingsManager: {
    create: () => ({
      getCompactionEnabled: mockFns.getCompactionEnabled,
      getCompactionReserveTokens: mockFns.getCompactionReserveTokens,
    }),
  },
}));

vi.mock("@mrclrchtr/supi-core/session", () => ({ getToolActivation: () => undefined }));

import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { analyzeContext, analyzeContextPressure } from "../../src/analysis.ts";

describe("analyzeContext edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFns.buildSessionContext.mockReturnValue({ messages: [] });
    mockFns.estimateTokens.mockReturnValue(0);
    mockFns.getLatestCompactionEntry.mockReturnValue(null);
    mockFns.getCompactionEnabled.mockReturnValue(true);
    mockFns.getCompactionReserveTokens.mockReturnValue(16384);
  });

  it("shows pending note when tokens is null", () => {
    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: null, contextWindow: 8192, percent: null }),
      getSystemPrompt: () => "",
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.approximationNote).toBe("Token count pending — send a message to refresh");
    expect(result.categories.unattributed).toBe(0);
    expect(result.usedTokens).toBe(0);
  });

  it("shows approximate note when getContextUsage returns undefined", () => {
    const ctx = makeCtx({
      getContextUsage: () => undefined,
      getSystemPrompt: () => "",
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.approximationNote).toBe("Approximate (no usage data available)");
    expect(result.categories.unattributed).toBe(0);
  });

  it("handles empty branch", () => {
    const ctx = makeCtx({
      sessionManager: { getBranch: vi.fn(() => []) },
      getContextUsage: () => ({ tokens: 0, contextWindow: 8192, percent: 0 }),
      getSystemPrompt: () => "",
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.categories.userMessages).toBe(0);
    expect(result.categories.assistantMessages).toBe(0);
    expect(result.categories.toolResults).toBe(0);
    expect(result.usedTokens).toBe(0);
  });

  it("counts the unsent prompt and leaves nothing unattributed without a measurement", () => {
    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: 0, contextWindow: 8192, percent: 0 }),
      getSystemPrompt: () => "S".repeat(400),
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.approximationNote).toBe("Token count pending — send a message to refresh");
    expect(result.categories.systemPrompt).toBe(100);
    expect(result.categories.unattributed).toBe(0);
    expect(result.usedTokens).toBe(100);
  });

  it("attributes fallback image estimates to user and tool-result categories", () => {
    const image = {
      type: "image",
      source: { type: "base64", mediaType: "image/png", data: "AA==" },
    };
    mockFns.buildSessionContext.mockReturnValue({
      messages: [
        { role: "user", content: [image], timestamp: 0 },
        {
          role: "toolResult",
          toolCallId: "tool-call",
          toolName: "read",
          content: [image],
          isError: false,
          timestamp: 0,
        },
      ],
    });
    mockFns.estimateTokens.mockReturnValue(1_200);
    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: null, contextWindow: 100_000, percent: null }),
      getSystemPrompt: () => "",
    });
    const pi = createPiMock();

    const snapshot = analyzeContextPressure(ctx as never);
    const report = analyzeContext(ctx as never, pi as never, undefined);

    expect(snapshot.usedTokens).toBe(2_400);
    expect(report.usedTokens).toBe(2_400);
    expect(report.categories.userMessages).toBe(1_200);
    expect(report.categories.toolResults).toBe(1_200);
    expect(Object.values(report.categories).reduce((total, tokens) => total + tokens, 0)).toBe(
      report.usedTokens,
    );
  });

  it("includes summary content in fallback snapshot and report estimates", () => {
    mockFns.buildSessionContext.mockReturnValue({
      messages: [
        {
          role: "compactionSummary",
          summary: "S".repeat(400),
          tokensBefore: 1_000,
        },
      ],
    });
    mockFns.estimateTokens.mockReturnValue(100);
    mockFns.getCompactionReserveTokens.mockReturnValue(100);
    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: null, contextWindow: 1_000, percent: null }),
      getSystemPrompt: () => "",
    });
    const pi = createPiMock();

    const snapshot = analyzeContextPressure(ctx as never);
    const report = analyzeContext(ctx as never, pi as never, undefined);

    expect(snapshot.usedTokens).toBe(100);
    expect(snapshot.headroomTokens).toBe(800);
    expect(report.categories.otherMessages).toBe(100);
  });

  it("reports factual compaction state on the active branch", () => {
    const branch = [
      {
        type: "message" as const,
        id: "1",
        parentId: null,
        timestamp: "0",
        message: { role: "user" as const, content: "hi", timestamp: 0 },
      },
      {
        type: "message" as const,
        id: "2",
        parentId: "1",
        timestamp: "0",
        message: { role: "assistant" as const, content: "hello", timestamp: 0 },
      },
      {
        type: "message" as const,
        id: "3",
        parentId: "2",
        timestamp: "0",
        message: { role: "user" as const, content: "again", timestamp: 0 },
      },
      {
        type: "message" as const,
        id: "4",
        parentId: "3",
        timestamp: "0",
        message: { role: "assistant" as const, content: "ok", timestamp: 0 },
      },
      {
        type: "compaction" as const,
        id: "5",
        parentId: "4",
        timestamp: "0",
        summary: "summary",
        firstKeptEntryId: "6",
        tokensBefore: 100,
      },
      {
        type: "message" as const,
        id: "6",
        parentId: "5",
        timestamp: "0",
        message: { role: "user" as const, content: "new", timestamp: 0 },
      },
    ] as unknown as import("@earendil-works/pi-coding-agent").SessionEntry[];

    mockFns.buildSessionContext.mockReturnValue({ messages: [] });
    mockFns.getLatestCompactionEntry.mockReturnValue({
      type: "compaction",
      id: "5",
      parentId: "4",
      timestamp: "0",
      summary: "summary",
      firstKeptEntryId: "6",
      tokensBefore: 100,
    });

    const ctx = makeCtx({
      sessionManager: { getBranch: vi.fn(() => branch) },
      getContextUsage: () => ({ tokens: 0, contextWindow: 8192, percent: 0 }),
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.compacted).toBe(true);
  });

  it("handles no model selected", () => {
    const ctx = {
      ...makeCtx({ getContextUsage: () => undefined }),
      model: undefined,
    } as unknown as ExtensionCommandContext;
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.modelName).toBe("No model selected");
    expect(result.contextWindow).toBeNull();
  });
});
