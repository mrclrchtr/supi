import { afterEach, beforeEach, expect, it, vi } from "vitest";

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
import { createHarness, inputs } from "../helpers/agent-run-harness.ts";

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

it("starts timeout measurement only immediately before prompting", async () => {
  vi.useFakeTimers();
  const ready = deferred<boolean | undefined>();
  const harness = createHarness(mocks);
  harness.session.prompt.mockImplementationOnce(
    async (_prompt, options) =>
      new Promise<void>(() => {
        options?.preflightResult?.("started");
      }),
  );
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "timed",
    timeoutMs: 10,
    readinessCheck: () => ready.promise,
    completionResolver: () => "done",
  });
  await vi.runAllTicks();
  expect(harness.session.prompt).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(100);
  expect(harness.session.prompt).not.toHaveBeenCalled();
  ready.resolve(true);
  await vi.runAllTicks();
  await vi.advanceTimersByTimeAsync(10);

  const outcome = await run.result;
  expect(outcome).toMatchObject({ kind: "timeout", timeoutMs: 10 });
  if (outcome.kind !== "timeout") return;
  expect(outcome.diagnostics.lifecycleTrace.entries).toEqual([
    { type: "timeout_expired" },
    { type: "abort_requested", reason: "timeout" },
  ]);
  expect(harness.session.abort).toHaveBeenCalledTimes(1);
});

it("does not start streaming when a subscriber cancels during prompt preflight", async () => {
  const harness = createHarness(mocks);
  let streamingStarted = false;
  harness.session.prompt.mockImplementationOnce(async (_prompt, options) => {
    options?.preflightResult?.("started");
    streamingStarted = true;
    harness.session.isStreaming = true;
    await new Promise<void>(() => {});
  });
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "cancel before streaming",
    completionResolver: () => "done",
  });
  let runningPublications = 0;
  let stopped: Promise<void> | undefined;
  run.subscribe((progress) => {
    if (progress.status !== "running") return;
    runningPublications++;
    if (runningPublications === 2) stopped = run.stop();
  });

  await vi.waitFor(() => expect(harness.session.prompt).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(stopped).toBeDefined());
  if (!stopped) throw new Error("The preflight subscriber did not stop the run.");
  await stopped;

  expect(streamingStarted).toBe(false);
  expect(harness.session.isStreaming).toBe(false);
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
});

it("clears queued messages and rejects extension sends at the cancellation fence", async () => {
  const harness = createHarness(mocks);
  harness.session.prompt.mockImplementationOnce(async (_prompt, options) => {
    harness.session.isStreaming = true;
    options?.preflightResult?.("started");
    harness.session.emit({ type: "queue_update", steering: ["queued"], followUp: ["later"] });
    await new Promise<undefined>(() => {});
  });
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "fenced",
    completionResolver: () => "done",
  });
  await vi.waitFor(() => expect(harness.session.prompt).toHaveBeenCalled());

  const stopped = run.stop();
  expect(harness.session.clearQueue).toHaveBeenCalledTimes(1);
  expect(() => harness.extensionRuntime.sendUserMessage("late")).toThrow(/closed|stale|active/i);

  await stopped;
  expect(() => harness.extensionRuntime.assertActive()).toThrow(/closed|stale|active/i);
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
});

it("skips unavailable turn steering, tolerates rejection and stops steering on cancellation", async () => {
  const { session } = createHarness(mocks);
  const controller = new AbortController();
  const steer = vi.fn(() => {
    throw new Error("unavailable");
  });
  let endTurn!: () => void;
  Object.assign(session.agent, {
    subscribe(listener: (event: unknown) => void) {
      endTurn = () => listener({ type: "turn_end", toolResults: [{}] });
      return () => {};
    },
    hasQueuedMessages: vi.fn(() => false).mockReturnValueOnce(true),
    steer,
  });
  const direction = vi.fn(() => "finish now");
  session.prompt.mockImplementationOnce(async (_prompt, options) => {
    options?.preflightResult?.("started");
    endTurn();
    session.isStreaming = true;
    endTurn(); // Queued user input takes priority.
    endTurn();
    controller.abort();
    endTurn();
  });
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "inspect",
    signal: controller.signal,
    turnEndSteering: direction,
    completionResolver: () => "done",
  });
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
  expect(direction).toHaveBeenCalledOnce();
  expect(steer).toHaveBeenCalledOnce();
});

it("allows active steering, makes stop idempotent, and settles after disposal", async () => {
  const harness = createHarness(mocks);
  let finishPrompt!: () => void;
  harness.session.prompt.mockImplementationOnce(
    async (_prompt, options) =>
      new Promise<void>((resolve) => {
        harness.session.isStreaming = true;
        options?.preflightResult?.("started");
        finishPrompt = resolve;
      }),
  );
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "long",
    completionResolver: () => "done",
  });
  const steeringSnapshots: boolean[] = [];
  run.subscribe(() => steeringSnapshots.push(run.steeringAvailable));
  await vi.waitFor(() => expect(harness.session.prompt).toHaveBeenCalled());
  expect(run.steeringAvailable).toBe(true);
  await expect(run.steer("redirect")).resolves.toBe("queued");
  const firstStop = run.stop();
  expect(run.steeringAvailable).toBe(false);
  const secondStop = run.stop();
  finishPrompt();
  await Promise.all([firstStop, secondStop]);
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
  await expect(run.steer("late")).resolves.toBe("not-running");
  expect(steeringSnapshots).toContain(true);
  expect(steeringSnapshots.at(-1)).toBe(false);
  expect(harness.session.abort).toHaveBeenCalledTimes(1);
  expect(harness.runtime.dispose).toHaveBeenCalledTimes(1);
});

it("returns Pi's handled steering disposition through the handle", async () => {
  const harness = createHarness(mocks);
  let finishPrompt!: () => void;
  harness.session.prompt.mockImplementationOnce(
    async (_prompt, options) =>
      new Promise<void>((resolve) => {
        harness.session.isStreaming = true;
        options?.preflightResult?.("started");
        finishPrompt = () => {
          harness.session.isStreaming = false;
          resolve();
        };
      }),
  );
  harness.session.steer.mockResolvedValueOnce("handled");
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "active handled steering",
    completionResolver: () => "done",
  });
  await vi.waitFor(() => expect(harness.session.prompt).toHaveBeenCalled());

  await expect(run.steer("Open help")).resolves.toBe("handled");
  finishPrompt();
  await expect(run.result).resolves.toMatchObject({ kind: "success", value: "done" });
});

it("memoizes reentrant stop calls before publishing stopping", async () => {
  const harness = createHarness(mocks);
  harness.session.prompt.mockImplementationOnce(
    async (_prompt, options) =>
      new Promise<void>(() => {
        options?.preflightResult?.("started");
      }),
  );
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "reentrant stop",
    completionResolver: () => "done",
  });
  await vi.waitFor(() => expect(harness.session.prompt).toHaveBeenCalled());
  let nestedStop: Promise<void> | undefined;
  run.subscribe((progress) => {
    if (progress.status === "stopping" && !nestedStop) nestedStop = run.stop();
  });
  const firstStop = run.stop();

  expect(nestedStop).toBe(firstStop);
  await firstStop;
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
  expect(harness.session.abort).toHaveBeenCalledTimes(1);
});

it("waits for prompt preflight to settle before disposing after stop", async () => {
  const harness = createHarness(mocks);
  let finishPreflight!: () => void;
  harness.session.prompt.mockImplementationOnce(
    async (_prompt, options) =>
      new Promise<void>(() => {
        finishPreflight = () => options?.preflightResult?.("handled");
      }),
  );
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "wait preflight",
    completionResolver: () => "done",
  });
  await vi.waitFor(() => expect(harness.session.prompt).toHaveBeenCalled());
  const stopped = run.stop();
  let stoppedEarly = false;
  void stopped.then(() => {
    stoppedEarly = true;
  });
  await Promise.resolve();
  expect(stoppedEarly).toBe(false);
  finishPreflight();

  await stopped;
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
});

it("lets cancellation win a timeout race and records one abort request", async () => {
  vi.useFakeTimers();
  const harness = createHarness(mocks);
  const controller = new AbortController();
  harness.session.prompt.mockImplementationOnce(
    async (_prompt, options) =>
      new Promise<undefined>(() => {
        options?.preflightResult?.("started");
      }),
  );
  harness.session.abort.mockImplementationOnce(() => new Promise<undefined>(() => {}));
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "race",
    signal: controller.signal,
    timeoutMs: 10,
    completionResolver: () => "done",
  });
  await flushMicrotasks();
  expect(harness.session.prompt).toHaveBeenCalled();
  controller.abort();
  await vi.advanceTimersByTimeAsync(10);
  expect(harness.session.abort).toHaveBeenCalledTimes(1);
  await vi.advanceTimersToNextTimerAsync();

  const outcome = await run.result;
  expect(outcome.kind).toBe("canceled");
  if (outcome.kind !== "canceled") return;
  expect(outcome.diagnostics.lifecycleTrace.entries).toEqual([
    { type: "abort_requested", reason: "canceled" },
  ]);
});

it("forces session disposal when graceful runtime shutdown exceeds its grace", async () => {
  vi.useFakeTimers();
  const harness = createHarness(mocks);
  const physicalDispose = harness.session.dispose;
  harness.runtime.dispose.mockImplementationOnce(() => new Promise<undefined>(() => {}));
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "forced disposal",
    completionResolver: () => "done",
  });
  await vi.waitFor(() => expect(harness.runtime.dispose).toHaveBeenCalledTimes(1));
  await vi.advanceTimersToNextTimerAsync();

  await expect(run.result).resolves.toMatchObject({ kind: "success", value: "done" });
  expect(physicalDispose).toHaveBeenCalledTimes(1);
});

it("does not let late graceful shutdown dispose the session twice", async () => {
  vi.useFakeTimers();
  const harness = createHarness(mocks);
  const physicalDispose = harness.session.dispose;
  let releaseShutdown!: () => void;
  harness.runtime.dispose.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        releaseShutdown = () => {
          harness.session.dispose();
          resolve();
        };
      }),
  );
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "late graceful disposal",
    completionResolver: () => "done",
  });
  await vi.waitFor(() => expect(harness.runtime.dispose).toHaveBeenCalledTimes(1));
  await vi.advanceTimersToNextTimerAsync();
  await expect(run.result).resolves.toMatchObject({ kind: "success", value: "done" });
  expect(physicalDispose).toHaveBeenCalledTimes(1);

  releaseShutdown();
  await Promise.resolve();
  expect(physicalDispose).toHaveBeenCalledTimes(1);
});

it("settles cancellation after abort grace when the provider never resolves", async () => {
  vi.useFakeTimers();
  const harness = createHarness(mocks);
  harness.session.prompt.mockImplementationOnce(
    async (_prompt, options) =>
      new Promise<undefined>(() => {
        options?.preflightResult?.("started");
      }),
  );
  const run = startAgentRun({
    inputs: inputs(),
    prompt: "hung abort",
    completionResolver: () => "done",
  });
  await flushMicrotasks();
  expect(harness.session.prompt).toHaveBeenCalled();
  harness.session.abort.mockImplementationOnce(() => new Promise<undefined>(() => {}));
  const stopped = run.stop();
  await vi.advanceTimersToNextTimerAsync();
  await stopped;
  await expect(run.result).resolves.toMatchObject({ kind: "canceled" });
  expect(harness.session.abort).toHaveBeenCalledTimes(1);
});

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index++) await Promise.resolve();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}
