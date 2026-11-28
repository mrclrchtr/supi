import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  AGENT_RUNS_WORKING_EVENT,
  PROGRESS_UI_END_EVENT,
  PROGRESS_UI_START_EVENT,
} from "@mrclrchtr/supi-core/session";
import { createPiMock, getHandlerOrThrow } from "@mrclrchtr/supi-test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { getAgentRunRegistry, withCancellableLoader } from "../../src/api.ts";
import type { AgentRunHandle, AgentRunOutcome, AgentRunProgress } from "../../src/types.ts";

let shutdown: (() => Promise<void>) | undefined;

afterEach(async () => {
  await shutdown?.();
  shutdown = undefined;
});

function makeHandle() {
  let resolve!: (outcome: AgentRunOutcome<string>) => void;
  const result = new Promise<AgentRunOutcome<string>>((done) => {
    resolve = done;
  });
  let progress: ((status: AgentRunProgress["status"]) => void) | undefined;
  const handle: AgentRunHandle<string> = {
    steeringAvailable: false,
    taskResult: result,
    result,
    subscribe(listener) {
      progress = (status) => listener({ status, turns: 0, toolUses: 0, toolErrors: 0 });
      progress("running");
      return () => undefined;
    },
    steer: vi.fn(async () => "handled" as const),
    stop: vi.fn(async () => undefined),
  };
  const finish = () =>
    resolve({ kind: "success", value: "done", usage: undefined } as AgentRunOutcome<string>);
  return { handle, finish, setStatus: (status: AgentRunProgress["status"]) => progress?.(status) };
}

function metadata(runKey: string) {
  return {
    runKey,
    taskId: runKey,
    kind: "Agent Run",
    label: "explore",
    cwd: "/repo",
    modelId: "test/model",
    thinkingLevel: "low" as const,
    tools: ["read"],
    startedAt: 1,
  };
}

it("announces each change of the working Agent Run count once per Pi runtime", async () => {
  const pi = createPiMock();
  const counts: unknown[] = [];
  pi.events.on(AGENT_RUNS_WORKING_EVENT, (data) =>
    counts.push((data as { working: number }).working),
  );
  const registry = getAgentRunRegistry(pi as unknown as ExtensionAPI);
  const close = async () => {
    await getHandlerOrThrow(pi, "session_shutdown")({}, {});
  };
  shutdown = close;
  // A second bundled runtime copy finds the same state and must not announce twice.
  expect(getAgentRunRegistry(pi as unknown as ExtensionAPI)).toBe(registry);

  const first = makeHandle();
  const second = makeHandle();
  registry.register({ metadata: metadata("a"), handle: first.handle });
  registry.register({ metadata: metadata("b"), handle: second.handle });
  registry.refresh();
  // A retrospective follows a ready result; the run no longer works on its task.
  first.setStatus("retrospecting");
  second.setStatus("retrospecting");
  expect(counts).toEqual([1, 2, 1, 0]);
  // /agents still lists retrospecting runs as active.
  expect(registry.hasActive()).toBe(true);

  first.finish();
  await first.handle.result;
  await Promise.resolve();
  shutdown = undefined;
  await close();
  expect(counts).toEqual([1, 2, 1, 0]);
});

it("announces the loader as a progress UI around ctx.ui.custom, also when it fails", async () => {
  const pi = createPiMock();
  const order: string[] = [];
  pi.events.on(PROGRESS_UI_START_EVENT, () => order.push("start"));
  pi.events.on(PROGRESS_UI_END_EVENT, () => order.push("end"));
  const custom = vi.fn(async () => {
    order.push("custom");
    throw new Error("closed");
  });
  const ctx = { ui: { custom, notify: vi.fn() } } as unknown as ExtensionCommandContext;

  await expect(withCancellableLoader(ctx, "Working…", async () => "value", { pi })).rejects.toThrow(
    "closed",
  );
  await expect(withCancellableLoader(ctx, "Working…", async () => "value")).rejects.toThrow(
    "closed",
  );

  expect(order).toEqual(["start", "custom", "end", "custom"]);
});
