import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createPiMock, getHandlerOrThrow, makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BASH_TIMEOUT_DEBUG_CATEGORY,
  BASH_TIMEOUT_RETRY_DEBUG_CATEGORY,
  bashTimeoutRule,
  registerBashTimeoutGuard,
} from "../../src/bash-timeout.ts";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "../../src/debug-registry.ts";

let tmpDir: string;

function setup(origin: "session" | "agent-run" = "session") {
  const pi = createPiMock();
  registerBashTimeoutGuard(pi, { origin });
  const ctx = makeCtx({ cwd: tmpDir });
  const toolCall = getHandlerOrThrow(pi, "tool_call");
  const update = getHandlerOrThrow(pi, "tool_execution_update");
  const end = getHandlerOrThrow(pi, "tool_execution_end");
  return {
    async call(
      id: string,
      input: { command: string; timeout?: number },
      parentToolCallId?: string,
    ) {
      const event = {
        type: "tool_call",
        toolName: "bash",
        toolCallId: id,
        input,
        parentToolCallId,
      };
      await toolCall(event, ctx);
      return event.input;
    },
    output: (id: string, text = "line") =>
      update(
        {
          type: "tool_execution_update",
          toolCallId: id,
          toolName: "bash",
          partialResult: { content: text ? [{ type: "text", text }] : [] },
        },
        ctx,
      ),
    end: (id: string, text: string, isError = true) =>
      end(
        {
          type: "tool_execution_end",
          toolCallId: id,
          toolName: "bash",
          isError,
          result: { content: [{ type: "text", text }] },
        },
        ctx,
      ),
  };
}

const events = (category: string) =>
  getDebugEvents({ category, allowRaw: true, includeRaw: true }).events;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "supi-bash-timeout-guard-"));
  vi.stubEnv("PI_CODING_AGENT_DIR", path.join(tmpDir, ".pi", "agent"));
  resetDebugRegistry();
  configureDebugRegistry({ enabled: true, agentAccess: "raw" });
  vi.useFakeTimers({ now: 0 });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  resetDebugRegistry();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("registerBashTimeoutGuard", () => {
  it("injects the default into top-level and nested calls and keeps explicit timeouts", async () => {
    const guard = setup();

    expect((await guard.call("a", { command: "pnpm test" })).timeout).toBe(600);
    expect((await guard.call("p/1", { command: "ls" }, "p")).timeout).toBe(600);
    expect((await guard.call("b", { command: "pnpm verify", timeout: 1800 })).timeout).toBe(1800);
  });

  it("names the configured default in the rules of bash, once and only while bash is selected", async () => {
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 900 } }),
    );
    const pi = createPiMock();
    registerBashTimeoutGuard(pi, { origin: "session" });
    const beforeAgentStart = getHandlerOrThrow(pi, "before_agent_start");
    const ctx = makeCtx({ cwd: tmpDir });
    const options = {
      selectedTools: ["bash"],
      toolGuidelines: { bash: ["Existing rule.", bashTimeoutRule(600)] } as Record<
        string,
        string[]
      >,
    };

    await beforeAgentStart({ systemPromptOptions: options }, ctx);
    await beforeAgentStart({ systemPromptOptions: options }, ctx);
    const withoutBash = { selectedTools: ["read"], toolGuidelines: {} as Record<string, string[]> };
    await beforeAgentStart({ systemPromptOptions: withoutBash }, ctx);

    expect(options.toolGuidelines.bash).toEqual([
      "Existing rule.",
      "`bash` calls without `timeout` stop after 900 seconds; set `timeout` for longer runs.",
    ]);
    expect(withoutBash.toolGuidelines).toEqual({});
  });

  it("records a timeout with injection, elapsed time, and output silence", async () => {
    const guard = setup("agent-run");
    await guard.call("a", { command: "pnpm test" });
    await guard.output("a", "");
    vi.setSystemTime(10_000);
    await guard.output("a");
    vi.setSystemTime(600_000);
    await guard.end("a", "loop\nloop\n\nCommand timed out after 600 seconds");

    expect(events(BASH_TIMEOUT_DEBUG_CATEGORY)).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          origin: "agent-run",
          timeoutSeconds: 600,
          injected: true,
          nested: false,
          elapsedMs: 600_000,
          lastOutputAgoMs: 590_000,
          backgroundKeptWriting: false,
          command: "pnpm test",
        }),
        rawData: { command: "pnpm test" },
      }),
    ]);
  });

  it("reports no output when bash sent only its empty start update", async () => {
    const guard = setup();
    await guard.call("a", { command: "sleep 6" });
    await guard.output("a", "");
    vi.setSystemTime(2_000);
    await guard.end("a", "Command timed out after 2 seconds");

    expect(events(BASH_TIMEOUT_DEBUG_CATEGORY)[0]?.data).toMatchObject({ lastOutputAgoMs: null });
  });

  it("ignores failures that are not timeouts, even when the output mentions one", async () => {
    const guard = setup();
    await guard.call("a", { command: "cat log" });
    await guard.end(
      "a",
      "Command timed out after 5 seconds\nmore output\n\nCommand exited with code 1",
    );

    expect(events(BASH_TIMEOUT_DEBUG_CATEGORY)).toEqual([]);
  });

  it("records a retry when a timed-out command is started again", async () => {
    const guard = setup();
    await guard.call("a", { command: "pnpm test" });
    vi.setSystemTime(600_000);
    await guard.end("a", "Command timed out after 600 seconds");
    vi.setSystemTime(630_000);
    await guard.call("b", { command: "pnpm test", timeout: 1800 });
    await guard.call("c", { command: "pnpm test", timeout: 1800 });

    expect(events(BASH_TIMEOUT_RETRY_DEBUG_CATEGORY)).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          previousTimeoutSeconds: 600,
          previousInjected: true,
          timeoutSeconds: 1800,
          injected: false,
          sinceTimeoutMs: 30_000,
        }),
      }),
    ]);
  });
});
