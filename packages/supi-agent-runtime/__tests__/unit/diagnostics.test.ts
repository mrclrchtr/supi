import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createAgentSession: vi.fn(),
  createAgentSessionRuntime: vi.fn(),
  createModelRuntime: vi.fn(async () => ({
    getProviders: vi.fn(() => []),
    registerNativeProvider: vi.fn(),
    refresh: vi.fn(async () => undefined),
  })),
}));

vi.mock("@earendil-works/pi-coding-agent", async (original) => ({
  ...(await original()),
  ModelRuntime: { create: mocks.createModelRuntime },
  createAgentSession: mocks.createAgentSession,
  createAgentSessionRuntime: mocks.createAgentSessionRuntime,
}));

import type { AgentRunDiagnostics } from "../../src/api.ts";
import { formatAgentRunDiagnostics, startAgentRun } from "../../src/api.ts";
import { createHarness, inputs } from "../helpers/agent-run-harness.ts";

beforeEach(() => vi.clearAllMocks());

async function failureDiagnostics(
  configure: (harness: ReturnType<typeof createHarness>) => void,
): Promise<AgentRunDiagnostics> {
  const harness = createHarness(mocks);
  configure(harness);
  const outcome = await startAgentRun({
    inputs: inputs(),
    prompt: "collect diagnostics",
    completionResolver: () => undefined,
  }).result;
  if (outcome.kind !== "failed" || outcome.failureCode === "session-creation-failed") {
    throw new Error("Expected an Agent Run failure with diagnostics");
  }
  return outcome.diagnostics;
}

describe("Agent Run diagnostics", () => {
  it("identifies a provider credit failure without retaining raw errors or requiring Usage", async () => {
    const harness = createHarness(mocks);
    harness.session.messages = [
      {
        role: "assistant",
        content: [],
        stopReason: "error",
        errorMessage: "Insufficient credits. private repository evidence api_key: fixture-secret",
      },
    ];
    const outcome = await startAgentRun({
      inputs: inputs(),
      prompt: "Provider failure",
      completionResolver: () => "not a success",
    }).result;
    expect(outcome).toMatchObject({
      kind: "failed",
      failureCode: "provider-error",
      diagnostics: { lastAssistantErrorText: "provider quota error [REDACTED]" },
    });
    expect(JSON.stringify(outcome)).not.toContain("fixture-secret");
    expect(JSON.stringify(outcome)).not.toContain("private repository evidence");
    expect(harness.runtime.dispose).toHaveBeenCalledOnce();
  });
  it.each([
    ["HTTP 402: insufficient credits", "provider status 402 quota error"],
    [
      '{"error":{"code":402,"message":"Payment required","request":"private-source"}}',
      "provider status 402 quota error",
    ],
    ["429 Too many requests", "provider status 429 rate-limit error"],
    ["HTTP status 503: overloaded", "provider status 503 provider-unavailable error"],
    ["Insufficient balance", "provider quota error"],
  ])("retains a safe reason for %s", async (errorMessage, expected) => {
    const diagnostics = await failureDiagnostics((harness) => {
      harness.session.messages = [
        { role: "assistant", content: [], stopReason: "error", errorMessage },
      ];
    });
    expect(diagnostics.lastAssistantErrorText).toBe(expected);
    expect(formatAgentRunDiagnostics(diagnostics).join("\n")).toContain(expected);
    expect(JSON.stringify(diagnostics)).not.toContain("private-source");
  });

  it("does not infer a provider failure from absent Usage", async () => {
    createHarness(mocks);
    const outcome = await startAgentRun({
      inputs: inputs(),
      prompt: "No Usage",
      completionResolver: () => "Done",
    }).result;
    expect(outcome).toMatchObject({ kind: "success", value: "Done" });
  });

  it("retains bounded safe metadata without assistant content or private tools", async () => {
    const diagnostics = await failureDiagnostics((harness) => {
      harness.session.messages = [
        {
          role: "assistant",
          content: [
            { type: "text", text: "private assistant content" },
            { type: "toolCall", name: "read" },
            { type: "toolCall", name: "private_tool" },
          ],
          stopReason: "error",
          errorMessage: `\u001b[31mAuthorization: Bearer private-token {"apiKey":"private-json-key"}\nAuthorization: Basic dXNlcjpwYXNz\nAuthorization: Digest username="a;b", response="private-digest" ${"x".repeat(700)}`,
        },
      ];
    });

    expect(diagnostics.lastAssistantToolCalls).toEqual(["read"]);
    expect(diagnostics.lastAssistantErrorText).toContain("[REDACTED]");
    expect(diagnostics.lastAssistantErrorText?.length).toBeLessThanOrEqual(500);
    const retained = JSON.stringify(diagnostics);
    for (const privateValue of [
      "private assistant content",
      "private-token",
      "private-json-key",
      "dXNlcjpwYXNz",
      "private-digest",
      "private_tool",
      "\u001b",
    ]) {
      expect(retained).not.toContain(privateValue);
    }
  });

  it("redacts provider credential forms through the Agent Run outcome", async () => {
    const escapedQuote = String.fromCharCode(92);
    const cases = [
      {
        error: '{"authorization":"Digest username=\\"u\\", response=\\"private-digest\\"}"',
        secrets: ["private-digest"],
      },
      {
        error: `{${escapedQuote}"authorization${escapedQuote}":${escapedQuote}"Basic escaped-value${escapedQuote}"}`,
        secrets: ["escaped-value"],
      },
      {
        error: `\u001b[31mAuthorization\u001b[0m: Basic ${"private-ansi-credential"}`,
        secrets: ["private-ansi-credential"],
      },
      {
        error: `Bearer ${["abc", "def"].join("\u001b[0m")}`,
        secrets: ["abcdef", "def"],
      },
      {
        error: `API key: ${"api-value"}; credential = ${"credential-value"}`,
        secrets: ["api-value", "credential-value"],
      },
      {
        error: `Incorrect API key provided: ${["sk", "example", "value"].join("-")}`,
        secrets: ["sk-example-value"],
      },
    ];

    for (const entry of cases) {
      const diagnostics = await failureDiagnostics((harness) => {
        harness.session.messages = [
          { role: "assistant", content: [], stopReason: "error", errorMessage: entry.error },
        ];
      });
      for (const secret of entry.secrets) {
        expect(diagnostics.lastAssistantErrorText).not.toContain(secret);
      }
    }

    const diagnostics = await failureDiagnostics((harness) => {
      harness.session.messages = [
        {
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage: "provider returned a response body with repository evidence",
        },
      ];
    });
    expect(diagnostics.lastAssistantErrorText).toBe("provider error");
  });

  it("bounds assistant tool metadata and discloses omitted calls", async () => {
    const names = Array.from({ length: 100 }, (_, index) => `tool-${index}`);
    const diagnostics = await failureDiagnostics((harness) => {
      harness.session.getActiveToolNames.mockReturnValue(names);
      harness.session.messages = [
        {
          role: "assistant",
          content: names.map((name) => ({ type: "toolCall", name })),
        },
      ];
    });

    expect(diagnostics.lastAssistantToolCalls?.length).toBeLessThan(names.length);
    expect(diagnostics.lastAssistantToolCallsDropped).toBeGreaterThan(0);
    expect(formatAgentRunDiagnostics(diagnostics).join("\n")).toContain("omitted");
  });

  it("fails closed for unknown metadata and throwing getters", async () => {
    const unknown = await failureDiagnostics((harness) => {
      harness.session.getActiveToolNames.mockImplementation(() => {
        throw new Error("private lookup error");
      });
      harness.session.messages = [
        {
          role: "assistant",
          content: [{ type: "toolCall", name: "private_tool" }],
          stopReason: "private_stop_reason",
        },
      ];
    });
    expect(unknown.lastAssistantStopReason).toBeUndefined();
    expect(unknown.lastAssistantToolCalls).toBeUndefined();
    expect(JSON.stringify(unknown)).not.toContain("private_");

    const assistant = { role: "assistant", stopReason: "error" } as Record<string, unknown>;
    Object.defineProperty(assistant, "content", {
      get() {
        throw new Error("private nested getter error");
      },
    });
    const nested = await failureDiagnostics((harness) => {
      harness.session.messages = [assistant];
    });
    expect(JSON.stringify(nested)).not.toContain("private");

    const throwing = await failureDiagnostics((harness) => {
      Object.defineProperty(harness.session, "messages", {
        get() {
          throw new Error("private messages getter error");
        },
      });
    });
    expect(throwing.lastAssistantStopReason).toBeUndefined();
    expect(JSON.stringify(throwing)).not.toContain("private");
  });

  it("keeps session-wide tokens for an ordinary failed run", async () => {
    const diagnostics = await failureDiagnostics((harness) => {
      harness.session.messages = [
        {
          role: "assistant",
          usage: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, totalTokens: 4 },
        },
      ];
      harness.session.getSessionStats.mockReturnValue({
        tokens: { input: 7, output: 8, cacheRead: 9, cacheWrite: 10, total: 34 },
        cost: 0,
      });
    });

    expect(diagnostics.tokens).toEqual({
      input: 7,
      output: 8,
      total: 34,
      cacheRead: 9,
      cacheWrite: 10,
    });
  });

  it("keeps allowlisted lifecycle activity and bounds retained history", async () => {
    const longName = `tool-${"x".repeat(200)}`;
    const diagnostics = await failureDiagnostics((harness) => {
      harness.session.getActiveToolNames.mockReturnValue(["read", longName]);
      harness.session.prompt.mockImplementationOnce(async (_prompt, options) => {
        options?.preflightResult?.("started");
        for (let index = 0; index < 100; index++) {
          harness.session.emit({ type: "agent_start" });
        }
        harness.session.emit({
          type: "tool_execution_start",
          toolName: "read",
          args: { private: "argument" },
        });
        harness.session.emit({
          type: "tool_execution_start",
          toolName: "private_tool",
          args: { private: "argument" },
        });
        harness.session.emit({ type: "tool_execution_start", toolName: longName });
        harness.session.emit({ type: "agent_settled" });
      });
    });

    expect(diagnostics.lifecycleTrace.entries.length).toBeLessThan(101);
    expect(diagnostics.lifecycleTrace.droppedCount).toBeGreaterThan(0);
    expect(diagnostics.lifecycleTrace.entries.at(-1)).toEqual({ type: "agent_settled" });
    expect(diagnostics.recentActivity).toContain("tool:start:read");
    const boundedName = diagnostics.recentActivity?.find((entry) =>
      entry.startsWith("tool:start:tool-"),
    );
    expect(boundedName?.length).toBeLessThan(`tool:start:${longName}`.length);
    expect(JSON.stringify(diagnostics)).not.toContain("private");
    expect(formatAgentRunDiagnostics(diagnostics).join("\n")).toContain(
      "Agent Run Lifecycle Trace",
    );
  });
});
