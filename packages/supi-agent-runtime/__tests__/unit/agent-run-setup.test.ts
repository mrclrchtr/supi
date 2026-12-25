import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refreshModelRuntime: vi.fn(async () => undefined),
  disposeModelRuntime: vi.fn(async () => undefined),
  createAgentSession: vi.fn(),
  createAgentSessionRuntime: vi.fn(),
  createModelRuntime: vi.fn(async () => ({
    dispose: mocks.disposeModelRuntime,
    getProviders: vi.fn(() => []),
    registerNativeProvider: vi.fn(),
    refresh: mocks.refreshModelRuntime,
  })),
}));

vi.mock("@earendil-works/pi-coding-agent", async (original) => ({
  ...(await original()),
  ModelRuntime: { create: mocks.createModelRuntime },
  createAgentSession: mocks.createAgentSession,
  createAgentSessionRuntime: mocks.createAgentSessionRuntime,
}));

import {
  type AgentRunSteerResult,
  formatAgentRunDiagnostics,
  startAgentRun,
} from "../../src/api.ts";
import { createHarness, inputs } from "../helpers/agent-run-harness.ts";

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

it.each(["refresh", "session"])("retires the model runtime on %s failure", async (phase) => {
  createHarness(mocks);
  const error = new Error("setup failed");
  if (phase === "refresh") {
    mocks.refreshModelRuntime.mockRejectedValueOnce(error);
  } else {
    mocks.createAgentSession.mockRejectedValueOnce(error);
  }
  const run = startAgentRun({ inputs: inputs(), prompt: "work", completionResolver: () => "done" });

  await expect(run.result).resolves.toMatchObject({
    kind: "failed",
    failureCode: "session-creation-failed",
  });
  expect(mocks.disposeModelRuntime).toHaveBeenCalledTimes(1);
});

it("rejects an unready session without prompting and tears down the observer", async () => {
  const { session, runtime } = createHarness(mocks);
  const teardown = vi.fn();
  let viewKeys: string[] = [];
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "work",
    readinessCheck: () => false,
    observer: (view) => {
      viewKeys = Object.keys(view);
      expect(Object.isFrozen(view)).toBe(true);
      expect(Object.isFrozen(view.model)).toBe(true);
      expect(Object.isFrozen(view.messages)).toBe(true);
      expect(Object.isFrozen(view.messages[0])).toBe(true);
      expect(Object.isFrozen(view.messages[0]?.content)).toBe(true);
      return teardown;
    },
    completionResolver: () => "done",
  });

  await expect(run.result).resolves.toMatchObject({
    kind: "failed",
    failureCode: "session-not-ready",
  });
  expect(session.prompt).not.toHaveBeenCalled();
  expect(runtime.dispose).toHaveBeenCalledTimes(1);
  expect(teardown).toHaveBeenCalledTimes(1);
  expect(viewKeys).not.toContain("session");
  expect(viewKeys).not.toContain("abort");
  expect(viewKeys).not.toContain("dispose");
});

it("exposes the effective prompt and render-only tool definitions to its observer", async () => {
  const harness = createHarness(mocks);
  const execute = vi.fn();
  const renderCall = vi.fn();
  Object.assign(harness.session, {
    systemPrompt: "Child system prompt",
    getAllTools: () => [{ name: "read" }],
    getToolDefinition: () => ({ name: "read", execute, renderCall }),
  });
  let systemPrompt: string | undefined;
  let toolRenderers: readonly { name: string; renderCall?: unknown }[] = [];
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "event snapshot",
    observer: (view) => {
      systemPrompt = view.systemPrompt;
      toolRenderers = view.getToolRenderers();
    },
    completionResolver: () => "done",
  });

  await expect(run.result).resolves.toMatchObject({ kind: "success", value: "done" });
  expect(mocks.disposeModelRuntime).toHaveBeenCalledTimes(1);
  expect(systemPrompt).toBe("Child system prompt");
  expect(toolRenderers).toEqual([{ name: "read", renderCall }]);
  expect(toolRenderers[0]).not.toHaveProperty("execute");
  expect(Object.isFrozen(toolRenderers)).toBe(true);
  expect(Object.isFrozen(toolRenderers[0])).toBe(true);
});

it("classifies observer setup errors as an unready session", async () => {
  const harness = createHarness(mocks);
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "observer error",
    observer: () => {
      throw new Error("private observer error");
    },
    completionResolver: () => "done",
  });

  await expect(run.result).resolves.toMatchObject({
    kind: "failed",
    failureCode: "session-not-ready",
  });
  expect(harness.session.prompt).not.toHaveBeenCalled();
});

it("cancels instead of reporting observer setup failure", async () => {
  const harness = createHarness(mocks);
  let rejectObserver!: (error: Error) => void;
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "cancel observer",
    observer: async () =>
      new Promise<undefined>((_resolve, reject) => {
        rejectObserver = reject;
      }),
    completionResolver: () => "done",
  });
  await vi.waitFor(() => expect(rejectObserver).toBeTypeOf("function"));
  const stopped = run.stop();
  rejectObserver(new Error("observer failed after cancellation"));

  await stopped;
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
  expect(harness.session.prompt).not.toHaveBeenCalled();
});

it("cancels instead of reporting readiness failure", async () => {
  const harness = createHarness(mocks);
  let rejectReadiness!: (error: Error) => void;
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "cancel readiness",
    readinessCheck: async () =>
      new Promise<boolean>((_resolve, reject) => {
        rejectReadiness = reject;
      }),
    completionResolver: () => "done",
  });
  await vi.waitFor(() => expect(rejectReadiness).toBeTypeOf("function"));
  const stopped = run.stop();
  rejectReadiness(new Error("readiness failed after cancellation"));

  await stopped;
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
  expect(harness.session.prompt).not.toHaveBeenCalled();
});

it("waits for extension work started during an accepted prompt", async () => {
  const harness = createHarness(mocks);
  let releaseContinuation!: () => void;
  const continuation = new Promise<void>((resolve) => {
    releaseContinuation = resolve;
  });
  harness.session.prompt.mockImplementationOnce(async (_prompt, options) => {
    options?.preflightResult?.("started");
    void harness.extensionRuntime.sendUserMessage("continuation");
  });
  harness.session.sendUserMessage.mockImplementationOnce(async () => continuation);
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "/handled-command",
    completionResolver: () => "done",
  });

  await vi.waitFor(() =>
    expect(harness.session.sendUserMessage).toHaveBeenCalledWith("continuation", undefined),
  );
  let settled = false;
  void run.result.then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);

  releaseContinuation();
  await expect(run.result).resolves.toMatchObject({ kind: "success", value: "done" });
  expect(harness.runtime.dispose).toHaveBeenCalledTimes(1);
});

it.each(["handled", "queued"] as const)(
  "does not start an initial Agent Run when Pi marks the prompt %s",
  async (disposition) => {
    const harness = createHarness(mocks);
    const completionResolver = vi.fn(() => "done");
    const resolveNext = vi.fn(() => undefined);
    harness.session.prompt.mockImplementationOnce(async (_prompt, options) => {
      options?.preflightResult?.(disposition);
    });
    const run = startAgentRun({
      inputs: inputs(),
      prompt: "/handled-command",
      completionResolver,
      continuation: { maxTurns: 1, resolveNext },
    });

    const outcome = await run.result;
    expect(outcome).toMatchObject({ kind: "failed", failureCode: "prompt-rejected" });
    if (outcome.kind === "failed" && outcome.failureCode !== "session-creation-failed") {
      expect(outcome.diagnostics.lifecycleTrace.entries).toContainEqual({
        type: "prompt_rejected",
        reason: disposition,
      });
      expect(formatAgentRunDiagnostics(outcome.diagnostics).join("\n")).toContain(
        `prompt_rejected(reason=${disposition})`,
      );
    }
    expect(completionResolver).not.toHaveBeenCalled();
    expect(resolveNext).not.toHaveBeenCalled();
    expect(harness.runtime.dispose).toHaveBeenCalledTimes(1);
  },
);

it("does not steer during the running transition before prompting starts", async () => {
  const harness = createHarness(mocks);
  let earlySteer: Promise<AgentRunSteerResult> | undefined;
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "early steer",
    completionResolver: () => "done",
  });
  run.subscribe((progress) => {
    if (progress.status === "running" && !earlySteer) earlySteer = run.steer("too early");
  });

  await expect(run.result).resolves.toMatchObject({ kind: "success", value: "done" });
  await expect(earlySteer).resolves.toBe("not-running");
  expect(harness.session.steer).not.toHaveBeenCalled();
});

it("distinguishes pre-start rejection from missing completion", async () => {
  const first = createHarness(mocks);
  const rejectedResolver = vi.fn(() => "done");
  first.session.prompt.mockImplementationOnce(async () => {
    throw new Error("pre-start prompt rejection");
  });
  const rejected = startAgentRun({
    inputs: inputs(),
    prompt: "reject",
    completionResolver: rejectedResolver,
  });
  const rejectedOutcome = await rejected.result;
  expect(rejectedOutcome).toMatchObject({
    kind: "failed",
    failureCode: "prompt-rejected",
  });
  expect(JSON.stringify(rejectedOutcome)).not.toContain("private");
  expect(rejectedResolver).not.toHaveBeenCalled();
  if (
    rejectedOutcome.kind === "failed" &&
    rejectedOutcome.failureCode !== "session-creation-failed"
  ) {
    expect(rejectedOutcome.diagnostics.lifecycleTrace.entries).toContainEqual({
      type: "prompt_rejected",
      reason: "threw-before-start",
    });
  }

  vi.clearAllMocks();
  const second = createHarness(mocks);
  const missing = startAgentRun({
    inputs: inputs(),
    prompt: "missing",
    completionResolver: () => undefined,
  });
  await expect(missing.result).resolves.toMatchObject({
    kind: "failed",
    failureCode: "missing-completion",
  });
  expect(second.session.prompt).toHaveBeenCalledTimes(1);
});

it("fails closed when the initial prompt resolves without a disposition", async () => {
  const harness = createHarness(mocks);
  const completionResolver = vi.fn(() => "stale completion");
  harness.session.prompt.mockImplementationOnce(async () => undefined);
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "missing disposition",
    completionResolver,
  });

  const outcome = await run.result;
  expect(outcome).toMatchObject({ kind: "failed", failureCode: "prompt-rejected" });
  if (outcome.kind === "failed" && outcome.failureCode !== "session-creation-failed") {
    expect(outcome.diagnostics.lifecycleTrace.entries).toContainEqual({
      type: "prompt_rejected",
      reason: "resolved-without-disposition",
    });
  }
  expect(completionResolver).not.toHaveBeenCalled();
  expect(harness.runtime.dispose).toHaveBeenCalledTimes(1);
});

it("calls a late observer cleanup after cancellation and never prompts", async () => {
  const harness = createHarness(mocks);
  let releaseObserver!: (cleanup: () => void) => void;
  const observerReady = new Promise<() => void>((resolve) => {
    releaseObserver = resolve;
  });
  const cleanup = vi.fn();
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "must not prompt",
    observer: async () => observerReady,
    completionResolver: () => "done",
  });

  await vi.waitFor(() => expect(harness.session.bindExtensions).toHaveBeenCalled());
  const stopped = run.stop();
  releaseObserver(cleanup);

  await stopped;
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
  expect(cleanup).toHaveBeenCalledTimes(1);
  expect(harness.session.prompt).not.toHaveBeenCalled();
});

it("waits through uncancelable setup, suppresses the prompt, and disposes late setup", async () => {
  let releaseRuntime!: () => void;
  const runtimeReady = new Promise<void>((resolve) => {
    releaseRuntime = resolve;
  });
  const harness = createHarness(mocks);
  const physicalDispose = harness.session.dispose;
  mocks.createAgentSessionRuntime.mockImplementationOnce(async (factory) => {
    await factory({ cwd: "/repo", agentDir: "/agent", sessionManager: {} });
    await runtimeReady;
    return harness.runtime;
  });
  const controller = new AbortController();
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "must not prompt",
    signal: controller.signal,
    completionResolver: () => "done",
  });
  await vi.waitFor(() => expect(mocks.createAgentSessionRuntime).toHaveBeenCalled());
  const stopped = run.stop();
  expect(harness.session.prompt).not.toHaveBeenCalled();
  releaseRuntime();

  await stopped;
  expect(physicalDispose).toHaveBeenCalledTimes(1);
  expect(mocks.disposeModelRuntime).toHaveBeenCalledTimes(1);
  expect(harness.runtime.dispose).not.toHaveBeenCalled();
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
  expect(harness.session.prompt).not.toHaveBeenCalled();
});

it.each(["failed", "canceled"])(
  "runs extension shutdown after a partial bind (%s)",
  async (outcome) => {
    const { session, runtime } = createHarness(mocks);
    const controller = new AbortController();
    session.bindExtensions.mockImplementationOnce(async () => {
      // Pi can still fail resource discovery after session_start has acquired providers.
      if (outcome === "canceled") controller.abort();
      throw new Error("Resource discovery failed");
    });
    const run = startAgentRun({
      inputs: inputs(),
      prompt: "must not prompt",
      signal: controller.signal,
      completionResolver: () => "done",
    });

    await expect(run.result).resolves.toMatchObject({ kind: outcome });
    expect(session.prompt).not.toHaveBeenCalled();
    expect(runtime.dispose).toHaveBeenCalledTimes(1);
  },
);

it("passes Pi's default tool selection with exclusions when the inputs carry no allowlist", async () => {
  createHarness(mocks);
  const { tools: _allowlist, ...base } = inputs();
  const run = startAgentRun({
    inputs: { ...base, excludeTools: ["agent_run"] },
    prompt: "work",
    completionResolver: () => "done",
  });

  await expect(run.result).resolves.toMatchObject({ kind: "success" });
  const options = mocks.createAgentSession.mock.calls[0]?.[0];
  expect(options).not.toHaveProperty("tools");
  expect(options).toMatchObject({ excludeTools: ["agent_run"] });
});

it("awaits the inputs' startup work after binding extensions and before the readiness check", async () => {
  const { session } = createHarness(mocks);
  const order: string[] = [];
  session.bindExtensions.mockImplementation(async () => {
    order.push("bind");
  });
  const run = startAgentRun({
    inputs: {
      ...inputs(),
      startupWork: async () => {
        order.push("startup work");
      },
    },
    prompt: "work",
    readinessCheck: () => {
      order.push("readiness");
      return true;
    },
    completionResolver: () => "done",
  });

  await expect(run.result).resolves.toMatchObject({ kind: "success" });
  expect(order).toEqual(["bind", "startup work", "readiness"]);
});
