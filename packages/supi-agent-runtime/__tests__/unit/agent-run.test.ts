import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { controlledSession, controlledUsage } from "@mrclrchtr/supi-test-utils/background";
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

import { startAgentRun } from "../../src/api.ts";
import { inputs } from "../helpers/agent-run-harness.ts";

function createSession() {
  let listener: ((event: { type: string }) => void) | undefined;
  const session = {
    agent: { waitForIdle: vi.fn(async () => undefined) },
    extensionRunner: { invalidate: vi.fn() },
    bindExtensions: vi.fn(async () => undefined),
    subscribe: vi.fn((callback: (event: { type: string }) => void) => {
      listener = callback;
      return vi.fn();
    }),
    prompt: vi.fn<AgentSession["prompt"]>(async (_prompt, options) => {
      options?.preflightResult?.("started");
      listener?.({ type: "agent_settled" });
    }),
    abort: vi.fn(async () => undefined),
    steer: vi.fn<AgentSession["steer"]>(async () => "queued"),
    sendUserMessage: vi.fn(async () => undefined),
    sendCustomMessage: vi.fn(async () => undefined),
    clearQueue: vi.fn(() => ({ steering: [], followUp: [] })),
    pendingMessageCount: 0,
    waitForIdle: vi.fn(async () => undefined),
    getActiveToolNames: vi.fn(() => ["read"]),
    getSessionStats: vi.fn(() => ({ tokens: { input: 1, output: 2, total: 3 } })),
    messages: [{ role: "assistant", content: [{ type: "text", text: "done" }] }],
    isIdle: true,
    dispose: vi.fn(),
  };
  return session;
}

describe("startAgentRun", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("delivers and detaches turn steering through a controlled background session", async () => {
    const child = controlledSession(["read"], controlledUsage);
    const { session, extensionRuntime, runtime } = child;
    mocks.createAgentSession.mockResolvedValueOnce({
      session,
      extensionsResult: { runtime: extensionRuntime },
    });
    mocks.createAgentSessionRuntime.mockImplementationOnce(async (factory) => {
      await factory({ cwd: "/repo", agentDir: "/agent", sessionManager: session.sessionManager });
      return runtime;
    });
    type Listener = Parameters<AgentSession["agent"]["subscribe"]>[0];
    const listeners = new Set<Listener>();
    session.agent.subscribe.mockImplementation((listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    });
    const signal = new AbortController().signal;
    const emit = async (event: Parameters<Listener>[0]) => {
      for (const listener of listeners) await listener(event, signal);
    };
    const delivered = vi.fn();
    const run = startAgentRun({
      inputs: inputs(),
      prompt: "inspect",
      turnEndSteering: () => "finish",
      onTurnSteeringDelivered: delivered,
      completionResolver: () => "done",
    });
    try {
      await vi.waitFor(() => expect(run.steeringAvailable).toBe(true));
      const call = { type: "toolCall" as const, id: "read-1", name: "read", arguments: {} };
      child.toolCalls(call);
      child.toolResult(call, [{ type: "text", text: "ok" }]);
      const [, message, result] = session.sessionManager.buildSessionContext().messages;
      if (result.role !== "toolResult") throw new Error("Missing tool result");
      await emit({ type: "turn_end", message, toolResults: [result] });
      expect(delivered).not.toHaveBeenCalled();
      const [queued] = session.agent.steer.mock.calls[0];
      await emit({ type: "message_start", message: queued });
      expect(delivered).toHaveBeenCalledOnce();
      child.finish();
      await expect(run.result).resolves.toMatchObject({ kind: "success" });
      expect(listeners.size).toBe(0);
    } finally {
      await run.stop();
    }
  });

  it("returns a handle, resolves caller completion, and exposes active steering", async () => {
    const session = createSession();
    const runtime = { session, dispose: vi.fn(async () => undefined) };
    mocks.createAgentSession.mockResolvedValue({
      session,
      extensionsResult: { runtime: {} as never },
    });
    mocks.createAgentSessionRuntime.mockImplementation(async (factory) => {
      await factory({ cwd: "/repo", agentDir: "/agent", sessionManager: {} });
      return runtime;
    });
    const observer = vi.fn();
    const progress = vi.fn();

    const run = startAgentRun({
      inputs: {
        cwd: "/repo",
        model: {
          provider: "test-provider",
          id: "test-model",
          api: "openai-completions",
          reasoning: false,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 10_000,
          maxTokens: 1_000,
        } as never,
        providerAuthority: {
          getProvider: () => ({
            id: "test-provider",
            name: "Test Provider",
            auth: {
              apiKey: {
                name: "Test key",
                resolve: async () => ({ auth: { apiKey: "test-key" } }),
              },
            },
            getModels: () => [],
            stream: vi.fn(),
            streamSimple: vi.fn(),
          }),
          getProviderAuth: async () => ({ auth: { apiKey: "test-key" } }),
        },
        thinkingLevel: "low",
        tools: ["read"],
        customTools: [],
        resourceLoader: { reload: vi.fn(async () => undefined) } as never,
        settingsManager: {} as never,
      },
      prompt: "work",
      readinessCheck: (view) => view.getActiveToolNames().includes("read"),
      completionResolver: (view) => (view.messages.length > 0 ? "complete" : undefined),
      observer,
    });

    const unsubscribe = run.subscribe(progress);
    const outcome = await run.result;
    expect(outcome).toMatchObject({ kind: "success", value: "complete" });
    expect(await run.steer("redirect")).toBe("not-running");
    expect(observer).toHaveBeenCalledTimes(1);
    expect(progress.mock.calls[0]?.[0].status).toBe("starting");
    unsubscribe();
  });
});
