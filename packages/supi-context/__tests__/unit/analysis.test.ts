import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFns = vi.hoisted(() => ({
  buildSessionContext: vi.fn(),
  estimateTokens: vi.fn(),
  getLatestCompactionEntry: vi.fn(),
  createSettingsManager: vi.fn(),
  getCompactionEnabled: vi.fn(() => true),
  getCompactionReserveTokens: vi.fn(() => 16384),
  getRegisteredContextProviders: vi.fn(),
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
  buildSessionContext: mockFns.buildSessionContext,
  estimateTokens: mockFns.estimateTokens,
  getLatestCompactionEntry: mockFns.getLatestCompactionEntry,
  SettingsManager: {
    create: mockFns.createSettingsManager,
  },
}));

vi.mock("@mrclrchtr/supi-core/context", () => ({
  getPromptSectionOwner: () => undefined,
  getRegisteredContextProviders: mockFns.getRegisteredContextProviders,
  getToolOwner: () => undefined,
}));

vi.mock("@mrclrchtr/supi-core/session", () => ({ getToolActivation: () => undefined }));

import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { analyzeContext, analyzeContextPressure } from "../../src/analysis.ts";

function createMockMessage(
  role: "user" | "assistant" | "toolResult",
  content: string,
  toolCalls?: Array<{ name: string; arguments: Record<string, unknown> }>,
) {
  if (role === "assistant") {
    const msgContent: Array<{
      type: string;
      text?: string;
      thinking?: string;
      name?: string;
      arguments?: Record<string, unknown>;
    }> = [{ type: "text", text: content }];
    if (toolCalls) {
      for (const tc of toolCalls) {
        msgContent.push({ type: "toolCall", name: tc.name, arguments: tc.arguments });
      }
    }
    return {
      role,
      content: msgContent,
      api: "openai",
      provider: "openai",
      model: "gpt-4",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: 0,
    } as unknown;
  }
  return { role, content: [{ type: "text", text: content }], timestamp: 0 } as unknown;
}

describe("analyzeContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFns.buildSessionContext.mockReturnValue({ messages: [] });
    mockFns.estimateTokens.mockImplementation((msg: { role: string; content: unknown }) => {
      const contentStr = JSON.stringify(msg.content);
      return Math.ceil(contentStr.length / 4);
    });
    mockFns.getLatestCompactionEntry.mockReturnValue(null);
    mockFns.createSettingsManager.mockReturnValue({
      getCompactionEnabled: mockFns.getCompactionEnabled,
      getCompactionReserveTokens: mockFns.getCompactionReserveTokens,
    });
    mockFns.getRegisteredContextProviders.mockReturnValue([]);
  });

  it("builds API view from branch entries", () => {
    const branch = [
      {
        type: "message" as const,
        id: "1",
        parentId: null,
        timestamp: "0",
        message: createMockMessage("user", "Hello"),
      },
    ] as unknown as import("@earendil-works/pi-coding-agent").SessionEntry[];
    mockFns.buildSessionContext.mockReturnValue({ messages: [createMockMessage("user", "Hello")] });

    const ctx = makeCtx({ sessionManager: { getBranch: vi.fn(() => branch) } });
    const pi = createPiMock();
    analyzeContext(ctx as never, pi as never, undefined);

    expect(mockFns.buildSessionContext).toHaveBeenCalledWith(branch);
  });

  it("buckets tokens by category", () => {
    const messages = [
      createMockMessage("user", "User msg"),
      createMockMessage("assistant", "Assistant reply"),
      createMockMessage("toolResult", "Tool output"),
    ];
    mockFns.buildSessionContext.mockReturnValue({ messages });

    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: null, contextWindow: 8192, percent: null }),
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.categories.userMessages).toBeGreaterThan(0);
    expect(result.categories.assistantMessages).toBeGreaterThan(0);
    expect(result.categories.toolResults).toBeGreaterThan(0);
  });

  it("separates tool calls from assistant text", () => {
    const messages = [
      createMockMessage("assistant", "Thinking...", [
        { name: "read", arguments: { path: "/file" } },
      ]),
    ];
    mockFns.buildSessionContext.mockReturnValue({ messages });

    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: null, contextWindow: 8192, percent: null }),
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.categories.assistantMessages).toBeGreaterThan(0);
    expect(result.categories.toolCalls).toBeGreaterThan(0);
  });

  it("counts the recorded system message once and reports the measured remainder", () => {
    const system = {
      role: "system",
      content: "",
      sections: { preamble: "P".repeat(400) },
      toolsAdded: [{ name: "read", description: "Read files", parameters: {} }],
      timestamp: 0,
    };
    mockFns.buildSessionContext.mockReturnValue({
      messages: [system, createMockMessage("user", "Hello")],
    });
    mockFns.estimateTokens.mockReturnValue(50);
    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: 1_000, contextWindow: 8192, percent: 12.2 }),
      // The rendered prompt duplicates the recorded sections and must not be counted again.
      getSystemPrompt: () => "S".repeat(4_000),
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.categories.systemPrompt).toBe(100);
    expect(result.categories.toolDeclarations).toBeGreaterThan(0);
    expect(result.categories.userMessages).toBe(50);
    expect(result.categories.otherMessages).toBe(0);
    expect(result.estimatedTokens).toBe(
      100 + result.categories.toolDeclarations + result.categories.userMessages,
    );
    expect(result.categories.unattributed).toBe(1_000 - result.estimatedTokens);
    expect(Object.values(result.categories).reduce((total, value) => total + value, 0)).toBe(
      result.usedTokens,
    );
  });

  it("calibrates estimates with the latest valid measured request", () => {
    const measuredAssistant = (input: number) => ({
      ...(createMockMessage("assistant", "") as object),
      usage: { input, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: input },
    });
    const system = {
      role: "system",
      content: "",
      sections: { preamble: "P".repeat(400) },
      timestamp: 0,
    };
    const failed = { ...measuredAssistant(5_000), stopReason: "error" };
    mockFns.estimateTokens.mockReturnValue(50);
    // Prefix of the latest valid request: system prompt 100 + user 50 = 150 estimated, 300 measured.
    mockFns.buildSessionContext.mockReturnValueOnce({
      messages: [system, createMockMessage("user", "second"), measuredAssistant(300), failed],
    });
    // Pi's order after a compaction: kept messages follow the summary and carry usage of the
    // pre-compaction context, and Pi reports no total until a new request succeeds.
    mockFns.buildSessionContext.mockReturnValueOnce({
      messages: [
        system,
        { role: "compactionSummary", summary: "", tokensBefore: 0, timestamp: 0 },
        createMockMessage("user", "kept"),
        measuredAssistant(150_000),
      ],
    });
    const measuredCtx = makeCtx({
      getContextUsage: () => ({ tokens: 500, contextWindow: 8192, percent: 6.1 }),
    });
    const compactedCtx = makeCtx({
      getContextUsage: () => ({ tokens: null, contextWindow: 8192, percent: null }),
    });

    const result = analyzeContext(measuredCtx as never, createPiMock() as never, undefined);
    const compacted = analyzeContext(compactedCtx as never, createPiMock() as never, undefined);

    expect(result.calibrationFactor).toBe(2);
    expect(result.categories.systemPrompt).toBe(200);
    expect(result.categories.userMessages).toBe(100);
    expect(result.categories.unattributed).toBe(500 - result.estimatedTokens);
    expect(compacted.calibrationFactor).toBeNull();
    expect(compacted.categories.systemPrompt).toBe(100);
  });

  it("measures tool declarations as sent and leaves hidden declarations out", () => {
    const sentDescription = `Read files\n\nCodemode: \`tools.read(args)\` resolves to a string.${"x".repeat(400)}`;
    mockFns.buildSessionContext.mockReturnValue({
      messages: [
        {
          role: "system",
          content: "",
          sections: { preamble: "P" },
          toolsAdded: [
            { name: "read", description: sentDescription, parameters: {} },
            { name: "web_search", description: "Search", parameters: {} },
          ],
          timestamp: 0,
        },
      ],
    });
    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: null, contextWindow: 8192, percent: null }),
    });
    const pi = createPiMock();
    vi.mocked(pi.getAllTools).mockReturnValue([
      {
        name: "read",
        description: "Read files",
        parameters: {} as never,
        exposure: "direct",
        sourceInfo: {
          source: "builtin",
          path: "builtin:read",
          scope: "temporary",
          origin: "top-level",
        },
      },
      {
        name: "web_search",
        description: "Search",
        parameters: {} as never,
        exposure: "direct",
        sourceInfo: {
          source: "npm:@mrclrchtr/supi-web",
          path: "/supi-web/src/extension.ts",
          scope: "user",
          origin: "package",
        },
      },
    ]);
    const result = analyzeContext(ctx as never, pi as never, {
      cwd: "/project",
      hiddenTools: ["web_search"],
    });

    expect(result.toolDeclarations).toEqual([
      {
        name: "read",
        tokens: expect.any(Number),
        source: "pi",
        owner: null,
        activation: { kind: "default", causes: [] },
      },
    ]);
    expect(result.toolDeclarations[0].tokens).toBeGreaterThan(sentDescription.length / 4);
  });

  it("derives reserve-adjusted capacity from the current session", () => {
    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: 50_000, contextWindow: 100_000, percent: 50 }),
      getSystemPrompt: () => "",
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.usedTokens).toBe(50_000);
    expect(result.reserveTokens).toBe(16_384);
    expect(result.headroomTokens).toBe(33_616);
    expect(result.usagePercent).toBe(50);
    expect(result.pressurePercent).toBe(59.8);
  });

  it("builds a constant-shape snapshot without diagnostic inventories", () => {
    const getSystemPrompt = vi.fn(() => "");
    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: 50_000, contextWindow: 100_000, percent: 50 }),
      getSystemPrompt,
    });
    const snapshot = analyzeContextPressure(ctx as never);

    expect(Object.keys(snapshot)).toEqual([
      "modelName",
      "contextWindow",
      "usedTokens",
      "usagePercent",
      "compactionEnabled",
      "reserveTokens",
      "headroomTokens",
      "pressurePercent",
      "compacted",
      "approximationNote",
    ]);
    expect(snapshot.headroomTokens).toBe(33_616);
    expect(mockFns.buildSessionContext).not.toHaveBeenCalled();
    expect(getSystemPrompt).not.toHaveBeenCalled();
    expect(mockFns.getRegisteredContextProviders).not.toHaveBeenCalled();
  });

  it("reads compaction settings with the active project trust state", () => {
    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: 50_000, contextWindow: 100_000, percent: 50 }),
      isProjectTrusted: vi.fn(() => false),
    });

    analyzeContextPressure(ctx as never);

    expect(mockFns.createSettingsManager).toHaveBeenCalledWith("/project", undefined, {
      projectTrusted: false,
    });
  });

  it("includes provider sections from registered context providers", () => {
    mockFns.buildSessionContext.mockReturnValue({ messages: [] });
    mockFns.getRegisteredContextProviders.mockReturnValue([
      {
        id: "lsp",
        label: "LSP",
        getData: () => ({ rewrites: 5, fallbacks: 1 }),
      },
    ]);

    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: null, contextWindow: 8192, percent: null }),
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.providerSections).toHaveLength(1);
    expect(result.providerSections[0]).toMatchObject({
      id: "lsp",
      label: "LSP",
      data: { rewrites: 5, fallbacks: 1 },
    });
  });

  it("omits providers that return null", () => {
    mockFns.buildSessionContext.mockReturnValue({ messages: [] });
    mockFns.getRegisteredContextProviders.mockReturnValue([
      {
        id: "lsp",
        label: "LSP",
        getData: () => null,
      },
    ]);

    const ctx = makeCtx({
      getContextUsage: () => ({ tokens: null, contextWindow: 8192, percent: null }),
    });
    const pi = createPiMock();
    const result = analyzeContext(ctx as never, pi as never, undefined);

    expect(result.providerSections).toHaveLength(0);
  });
});
