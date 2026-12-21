import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { registerBashTimeoutGuard } from "@mrclrchtr/supi-core/bash-timeout";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { answerAgentRunChildQueries } from "@mrclrchtr/supi-core/session";
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { expect, it, onTestFinished, vi } from "vitest";
import processes from "../../src/extension.ts";

it("keeps background tools out of ambient Agent Run children", async () => {
  const offline = await createOfflineSession({
    bindings: { mode: "rpc" },
    extensionFactories: [
      (pi) => {
        answerAgentRunChildQueries(pi.events);
      },
      processes,
    ],
  });
  onTestFinished(() => offline.dispose());
  for (const name of ["process_start", "process_result", "process_stop", "process_list"]) {
    expect(offline.session.getToolDefinition(name)).toBeUndefined();
  }
});

it.each(["print", "json"] as const)("rejects background launches in %s mode", async (mode) => {
  const offline = await createOfflineSession({
    bindings: { mode },
    extensionFactories: [processes],
  });
  onTestFinished(() => offline.dispose());
  const result = await offline.callTool("process_start", { command: "touch unexpected" });
  expect(result.isError).toBe(true);
  expect(result.content).toMatchObject([{ text: expect.stringMatching(/TUI.*RPC/) }]);
  expect(existsSync(join(offline.cwd, "unexpected"))).toBe(false);
});

it("binds RPC and leaves foreground Bash waiting for its normal exit", async () => {
  let mode: string | undefined;
  const { callTool } = await open((pi) => {
    pi.on("tool_call", (event, ctx) => {
      if (event.toolName === "bash") mode = ctx.mode;
    });
  });
  const result = await callTool("bash", { command: "printf foreground; exit 7" });
  expect(mode).toBe("rpc");
  expect(result.isError).toBe(true);
  expect(result.content).toMatchObject([{ text: expect.stringMatching(/foreground.*code 7/s) }]);
});

async function open(...extensions: ExtensionFactory[]) {
  const results = new Map<string, unknown>();
  const offline = await createOfflineSession({
    bindings: { mode: "rpc" },
    extensionFactories: [
      processes,
      ...extensions,
      (pi) => {
        pi.on("tool_result", (event) => {
          results.set(event.toolCallId, event.structuredContent);
        });
      },
    ],
  });
  onTestFinished(() => offline.dispose());
  return {
    ...offline,
    data(message: { toolCallId: string; toolName: string }) {
      const value = results.get(message.toolCallId);
      const schema = offline.session.getToolDefinition(message.toolName)?.outputSchema;
      if (!schema) throw new Error("Missing output schema");
      expect(Value.Check(schema, value)).toBe(true);
      expect(JSON.parse(JSON.stringify(value))).toEqual(value);
      if (
        !value ||
        typeof value !== "object" ||
        !("processId" in value) ||
        typeof value.processId !== "string"
      ) {
        throw new Error("Missing processId");
      }
      return { ...value, processId: value.processId };
    },
  };
}

it("returns a handle before settlement and runs independent work across turns", async () => {
  let ready!: () => void;
  const output = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const { callTool, data, cwd } = await open((pi) => {
    pi.on("tool_result", (event) => {
      const value = event.structuredContent;
      if (event.toolName === "process_result") {
        return {
          content: [{ type: "text", text: "hooked" }, ...event.content],
          structuredContent: value,
        };
      }
      if (event.toolName !== "bash" || !event.parentToolCallId) return;
      if (value && typeof value === "object" && "output" in value)
        return { structuredContent: { ...value, output: "filtered" } };
    });
    pi.on("tool_execution_update", (event) => {
      if (
        event.toolName === "bash" &&
        event.parentToolCallId &&
        event.partialResult.content[0]?.text === "ready"
      )
        ready();
    });
  });
  const command =
    "printf ready; for i in {1..200}; do [ -f release ] && exit 0; sleep .02; done; exit 9";
  const launch = await callTool("process_start", { command, label: "gate" });
  const start = data(launch);
  expect(start).toMatchObject({ processId: expect.any(String), status: "starting", label: "gate" });
  const { processId } = start;
  try {
    await output;
    const independent = await callTool("bash", { command: "printf independent" });
    expect(independent.content).toMatchObject([{ text: "independent" }]);
    expect(processId).not.toMatch(/^\d+$/);
    const live = await callTool("process_result", { processId });
    expect(data(live)).toMatchObject({ processId, status: "running", output: "ready" });
    expect(live.content).toMatchObject([
      { text: "hooked" },
      { text: expect.stringContaining("ready") },
    ]);
  } finally {
    await writeFile(join(cwd, "release"), "");
  }
  const done = await callTool("process_result", { processId, wait: true });
  expect(done.isError).toBe(false);
  expect(data(done)).toMatchObject({
    processId,
    status: "succeeded",
    exit_code: 0,
    output: "filtered",
  });
  expect(JSON.stringify(done.content)).not.toContain("ready");
});

it("keeps identical output distinguishable through repeated settled Codemode collections", async () => {
  const { runScript, callTool, data } = await open();
  const discovery = await runScript('return await api({ namespace: "process" })');
  expect(discovery.isError).toBe(false);
  const namespace = discovery.content.at(-1);
  if (namespace?.type !== "text") throw new Error("Missing process namespace");
  expect(namespace.text).toContain("process_start");
  expect(namespace.text).toContain("process_result");
  const script = await runScript(`
    const starts = await Promise.all([0, 1].map(code =>
      tools.process_start({ command: "printf same; exit " + code })));
    const collect = () => Promise.allSettled(starts.map(({ processId }) =>
      tools.process_result({ processId, wait: true })));
    return JSON.stringify([starts, await collect(), await collect()]);
  `);
  expect(script.isError, JSON.stringify(script.content)).toBe(false);
  const block = script.content.at(-1);
  if (block?.type !== "text") throw new Error("Missing Codemode output");
  const [starts, first, second] = JSON.parse(block.text);
  const [success, failure] = starts;
  expect(success.processId).not.toEqual(failure.processId);
  expect(first).toMatchObject([
    {
      status: "fulfilled",
      value: { processId: success.processId, status: "succeeded", exit_code: 0, output: "same" },
    },
    {
      status: "fulfilled",
      value: { processId: failure.processId, status: "failed", exit_code: 1, output: "same" },
    },
  ]);
  expect(second).toEqual(first);
  const failed = await callTool("process_result", { processId: failure.processId, wait: false });
  expect(failed.isError).toBe(true);
  expect(data(failed)).toEqual(first[1].value);
  expect(failed.content).toMatchObject([
    {
      text: expect.stringMatching(
        new RegExp(`${failure.processId}.*failed.*exit_code=1.*same`, "s"),
      ),
    },
  ]);
});

it("reports a permission denial without retrying or running locally", async () => {
  let attempts = 0;
  const { callTool, data, cwd } = await open((pi) => {
    pi.on("tool_call", (event) => {
      if (event.toolName === "bash" && ++attempts === 1)
        return { block: true, reason: "Denied by policy" };
    });
  });
  const start = data(await callTool("process_start", { command: "touch forbidden" }));
  expect(start).toMatchObject({ label: "touch forbidden" });
  const { processId } = start;
  const denied = await callTool("process_result", { processId, wait: true });
  expect(denied.isError).toBe(true);
  expect(data(denied)).toMatchObject({
    processId,
    status: "error",
    reason: expect.stringContaining("Denied by policy"),
  });
  expect(existsSync(join(cwd, "forbidden"))).toBe(false);
});

it("respects result redaction and never treats output text as an exit code", async () => {
  const { callTool, data } = await open((pi) => {
    pi.on("tool_result", (event) => {
      if (event.toolName === "bash") return { content: [{ type: "text", text: "exit_code=0" }] };
    });
  });
  const { processId } = data(await callTool("process_start", { command: "printf sensitive" }));
  const result = await callTool("process_result", { processId, wait: true });
  expect(result.isError).toBe(true);
  expect(data(result)).toMatchObject({
    processId,
    status: "error",
    reason: expect.stringMatching(/outcome/i),
    output: "exit_code=0",
  });
  expect(data(result)).not.toHaveProperty("exit_code");
  expect(JSON.stringify(result.content)).not.toContain("sensitive");
});

it.each(["disabled", "incompatible"])("does not execute with %s Bash", async (mode) => {
  const { callTool, data, cwd } = await open((pi) => {
    if (mode === "disabled") {
      pi.on("session_start", () =>
        pi.setActiveTools(pi.getActiveTools().filter((name) => name !== "bash")),
      );
    } else {
      pi.registerTool({
        name: "bash",
        label: "Other Bash",
        description: "Not native Bash",
        parameters: Type.Object({ command: Type.String() }),
        outputSchema: Type.Object({ output: Type.String(), exit_code: Type.String() }),
        async execute(_id, { command }) {
          return {
            content: [{ type: "text", text: command }],
            structuredContent: { output: command, exit_code: "0" },
            details: undefined,
          };
        },
      });
    }
  });
  const { processId } = data(await callTool("process_start", { command: "touch forbidden" }));
  const failed = await callTool("process_result", { processId, wait: true });
  expect(failed.isError).toBe(true);
  expect(data(failed)).toMatchObject({
    processId,
    status: "error",
    reason: expect.stringMatching(/bash/i),
    output: "",
  });
  expect(existsSync(join(cwd, "forbidden"))).toBe(false);
});

it("distinguishes live preview truncation from a save error on complete output", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { callTool, data } = await open((pi) => {
    pi.registerTool({
      name: "bash",
      label: "Bash",
      description: "Bash with a long live update",
      parameters: Type.Object({ command: Type.String(), timeout: Type.Optional(Type.Number()) }),
      outputSchema: Type.Object({ output: Type.String(), exit_code: Type.Number() }),
      async execute(_id, _args, _signal, onUpdate) {
        onUpdate?.({ content: [{ type: "text", text: "x".repeat(60_000) }], details: undefined });
        await gate;
        return {
          content: [{ type: "text", text: "done" }],
          structuredContent: { output: "done", exit_code: 0, full_output_error: "disk full" },
          details: undefined,
        };
      },
    });
  });
  const { processId } = data(await callTool("process_start", { command: "true" }));
  try {
    const live = await callTool("process_result", { processId });
    expect(data(live)).toMatchObject({ status: "running", truncated: true });
    const block = live.content[0];
    if (block.type !== "text") throw new Error("Missing snapshot");
    expect(block.text).toContain("live snapshot");
    expect(block.text).toContain("truncated");
    expect(block.text).not.toContain("no Bash spill");
    const page = await callTool("process_result", { processId, lines: { from: 1 } });
    expect(data(page)).toMatchObject({
      output: "",
      output_notice: expect.stringMatching(/unavailable/i),
    });
  } finally {
    release();
  }
  const done = await callTool("process_result", { processId, wait: true });
  const block = done.content[0];
  if (block.type !== "text") throw new Error("Missing result");
  expect(block.text).toContain("disk full");
  expect(block.text).not.toContain("truncated");
});

it("links a truncated preview to the full filtered output, not Bash's raw spill", async () => {
  const output = "filtered".repeat(8_000);
  const { callTool, data } = await open((pi) => {
    pi.on("tool_result", (event) => {
      if (event.toolName === "bash")
        return {
          structuredContent: { output, exit_code: 0, truncated: false, wall_time_seconds: 0 },
        };
    });
  });
  const command = "printf '%60000s' sensitive";
  const { processId } = data(await callTool("process_start", { command }));
  const result = await callTool("process_result", { processId, wait: true });
  const view = data(result);
  expect(view).toMatchObject({ output, truncated: false, full_output_path: expect.any(String) });
  if (!("full_output_path" in view) || typeof view.full_output_path !== "string")
    throw new Error("Missing spill path");
  expect(result.content).toMatchObject([{ text: expect.stringContaining(view.full_output_path) }]);
  expect(await readFile(view.full_output_path, "utf8")).toBe(output);
});

it("reuses Bash's full output path when even the structured log is truncated", async () => {
  let path: unknown;
  const { callTool, data } = await open((pi) => {
    pi.on("tool_result", (event) => {
      const value = event.structuredContent;
      if (event.toolName !== "bash") return;
      if (value && typeof value === "object" && "full_output_path" in value)
        path = value.full_output_path;
    });
  });
  const command = "printf '%1100000s' tail";
  const { processId } = data(await callTool("process_start", { command }));
  const result = await callTool("process_result", { processId, wait: true });
  if (typeof path !== "string") throw new Error("Missing Bash spill");
  expect(data(result)).toMatchObject({ truncated: true, full_output_path: path });
  expect(result.content).toMatchObject([{ text: expect.stringContaining(path) }]);
});

it("keeps the failure header ahead of a bounded log preview", async () => {
  const { callTool, data } = await open((pi) => {
    pi.on("tool_result", (event) => {
      if (event.toolName === "bash")
        return {
          structuredContent: {
            output: `${"x".repeat(60_000)}tail`,
            exit_code: 3,
            truncated: true,
            full_output_error: "disk full",
            wall_time_seconds: 0,
          },
        };
    });
  });
  const { processId } = data(await callTool("process_start", { command: "exit 3" }));
  const failed = await callTool("process_result", { processId, wait: true });
  expect(data(failed)).toMatchObject({ truncated: true, full_output_error: "disk full" });
  const block = failed.content[0];
  if (block.type !== "text") throw new Error("Missing failure");
  expect(block.text.startsWith(processId)).toBe(true);
  expect(block.text.slice(0, 100)).toMatch(/failed.*exit_code=3/);
  expect(block.text).toContain("disk full");
  expect(block.text.endsWith("tail")).toBe(true);
  expect(block.text.length).toBeLessThan(52_000);
});

it("shares an empty terminal result between concurrent waiters without rerunning Bash", async () => {
  const { runScript, cwd } = await open();
  const script = await runScript(`
    const { processId } = await tools.process_start({ command: "printf x >> runs; exit 0" });
    const read = () => tools.process_result({ processId, wait: true });
    return JSON.stringify(await Promise.all([read(), read()]));
  `);
  const block = script.content.at(-1);
  if (block?.type !== "text") throw new Error("Missing Codemode output");
  const [first, second] = JSON.parse(block.text);
  expect(first).toMatchObject({ status: "succeeded", exit_code: 0, output: "" });
  expect(second).toEqual(first);
  expect(await readFile(join(cwd, "runs"), "utf8")).toBe("x");
});

it("bounds background Bash without Extras and rejects invalid deadlines before launch", async () => {
  const { callTool, data, cwd } = await open();
  for (const timeout of [0, -1, 2147484]) {
    expect((await callTool("process_start", { command: "touch invalid", timeout })).isError).toBe(
      true,
    );
  }
  expect(existsSync(join(cwd, "invalid"))).toBe(false);
  const started = data(
    await callTool("process_start", {
      command: "echo 'Command timed out after 600 seconds'; exit 2",
    }),
  );
  expect(started).toMatchObject({ timeout: 600 });
  const result = await callTool("process_result", { processId: started.processId, wait: true });
  expect(data(result)).toMatchObject({ status: "failed", exit_code: 2 });

  const dir = join(cwd, ".pi", "supi");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "config.json"),
    JSON.stringify({ "bash-timeout": { defaultTimeout: 2147484 } }),
  );
  const rejected = await callTool("process_start", { command: "touch invalid" });
  expect(rejected.isError).toBe(true);
  expect(rejected.content).toMatchObject([
    { text: expect.stringContaining("bash-timeout.defaultTimeout") },
  ]);
  expect(existsSync(join(cwd, "invalid"))).toBe(false);
});

it.each([false, true])(
  "enforces inherited and explicit Bash timeouts with Extras guard=%s",
  async (guard) => {
    configureDebugRegistry({ enabled: true, agentAccess: "raw" });
    onTestFinished(resetDebugRegistry);
    const { callTool, data, cwd } = await open((pi) => {
      if (guard) registerBashTimeoutGuard(pi, { origin: "session" });
    });
    const dir = join(cwd, ".pi", "supi");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "config.json"),
      JSON.stringify({ "bash-timeout": { defaultTimeout: 0.25 } }),
    );
    for (const timeout of [undefined, 0.15]) {
      const command = "sh -c 'printf partial; sleep 0.5; touch survived' & wait";
      const start = data(await callTool("process_start", { command, ...(timeout && { timeout }) }));
      expect(start).toMatchObject({ timeout: timeout ?? 0.25 });
      const result = await callTool("process_result", { processId: start.processId, wait: true });
      expect(result.isError).toBe(true);
      expect(data(result)).toMatchObject({
        status: "timed_out",
        output: "partial",
        reason: expect.stringContaining("timed out"),
      });
      expect(data(result)).not.toHaveProperty("exit_code");
      expect(result.content).toMatchObject([
        { text: expect.stringMatching(/timed_out.*partial/s) },
      ]);
    }
    const events = getDebugEvents({ category: "bash-timeout" }).events;
    expect(events).toHaveLength(guard ? 2 : 0);
    if (guard) {
      const diagnostics = events.map((event) => event.data);
      expect(diagnostics).toContainEqual(
        expect.objectContaining({ timeoutSeconds: 0.25, injected: true }),
      );
      expect(diagnostics).toContainEqual(
        expect.objectContaining({ timeoutSeconds: 0.15, injected: false }),
      );
    }
    expect((await callTool("bash", { command: "sleep 0.55", timeout: 2 })).isError).toBe(false);
    expect(existsSync(join(cwd, "survived"))).toBe(false);
  },
);

it("keeps a stop during Bash startup pending until cleanup, then retains cancellation", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { callTool, data, cwd } = await open((pi) => {
    pi.on("tool_call", async (event) => {
      if (event.toolName === "bash") await gate;
    });
  });
  const { processId } = data(await callTool("process_start", { command: "touch unwanted" }));
  try {
    expect((await callTool("process_stop", { processId, all: true })).isError).toBe(true);
    for (let i = 0; i < 2; i++) {
      expect(data(await callTool("process_stop", { processId }))).toEqual({
        processId,
        status: "stopping",
      });
    }
    expect(data(await callTool("process_result", { processId }))).toMatchObject({
      status: "stopping",
    });
  } finally {
    release();
  }
  const done = await callTool("process_result", { processId, wait: true });
  expect(done.isError).toBe(true);
  expect(data(done), JSON.stringify(done.content)).toMatchObject({
    status: "canceled",
    output: "",
  });
  expect(data(done)).not.toHaveProperty("exit_code");
  expect(done.content).toMatchObject([{ text: expect.stringContaining("canceled") }]);
  expect(data(await callTool("process_stop", { processId }))).toEqual({
    processId,
    status: "canceled",
  });
  expect(data(await callTool("process_result", { processId }))).toEqual(data(done));
  expect(existsSync(join(cwd, "unwanted"))).toBe(false);
});

it("releases a Codemode waiter and stops only the selected Bash child", async () => {
  let ready!: () => void;
  const output = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const { callTool, data, runScript, cwd } = await open((pi) => {
    pi.on("tool_execution_update", (event) => {
      if (event.toolName === "bash" && event.partialResult.content[0]?.text === "ready") ready();
    });
  });
  const command = "sh -c 'printf ready; sleep 0.6; touch survived' & wait";
  const { processId } = data(await callTool("process_start", { command, timeout: 3 }));
  await output;
  const script = await runScript(`
    const processId = "${processId}";
    const other = await tools.process_start({ command: "sleep 0.7; printf sibling" });
    const waiting = tools.process_result({ processId, wait: true });
    const stop = await tools.process_stop({ processId });
    const done = await tools.process_result({ processId: other.processId, wait: true });
    return JSON.stringify([stop, await waiting, done, await tools.process_stop({ processId: other.processId })]);
  `);
  const block = script.content.at(-1);
  if (block?.type !== "text") throw new Error("Missing Codemode output");
  expect(JSON.parse(block.text)).toMatchObject([
    { processId, status: "stopping" },
    { processId, status: "canceled", output: "ready" },
    { status: "succeeded", output: "sibling", exit_code: 0 },
    { status: "succeeded" },
  ]);
  expect(existsSync(join(cwd, "survived"))).toBe(false);
});

it("selects absolute lines, tails and status without consuming a failed result", async () => {
  const { callTool, data, runScript } = await open();
  const { processId } = data(
    await callTool("process_start", { command: "printf 'one\\n\\nthree\\nfour\\n'; exit 2" }),
  );
  for (const [lines, output] of [
    [{ from: 2, to: 3 }, "\nthree"],
    [{ last: 0 }, ""],
    [{ last: 1 }, "four"],
    [{ from: 3 }, "three\nfour"],
  ] as const) {
    const result = await callTool("process_result", { processId, wait: true, lines });
    expect(data(result)).toMatchObject({ processId, status: "failed", exit_code: 2, output });
    expect(result.content).toMatchObject([{ text: expect.stringContaining("exit_code=2") }]);
    expect(JSON.stringify(result.content)).not.toContain("one");
  }
  const script = await runScript(
    `return (await tools.process_result({ processId: "${processId}", lines: { from: 1, to: 1 } })).output`,
  );
  expect(script.content.at(-1)).toMatchObject({ text: "one" });
  const invalidSelections: Record<string, number>[] = [
    {},
    { last: -1 },
    { last: 1.5 },
    { from: 0 },
    { to: 2 },
    { from: 2, to: 1 },
    { last: 0, from: 1 },
  ];
  for (const lines of invalidSelections) {
    const invalid = await callTool("process_result", { processId, lines });
    expect(invalid.isError).toBe(true);
    expect(JSON.stringify(invalid.content)).not.toContain("exit_code=2");
  }
});

function outputGate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it.each(["timed_out", "canceled"])(
  "keeps the clipped Bash error tail separate from absolute lines when %s",
  async (status) => {
    const ready = outputGate();
    const { callTool, data } = await open((pi) => {
      pi.on("tool_execution_update", (event) => {
        if (event.toolName === "bash" && event.partialResult.content[0]?.text?.includes("end"))
          ready.resolve();
      });
    });
    const prefix = status === "timed_out" ? "printf '%s\\n' {1..3000}" : "printf '%60000s\\n' x";
    const command = `${prefix}; printf end; sleep 10`;
    const timeout = status === "timed_out" ? 1 : 5;
    const { processId } = data(await callTool("process_start", { command, timeout }));
    if (status === "canceled") {
      await ready.promise;
      await callTool("process_stop", { processId });
    }
    const tail = data(
      await callTool("process_result", { processId, wait: true, lines: { last: 1 } }),
    );
    expect(tail).toMatchObject({ status, truncated: true, output: "end" });
    expect(tail).not.toHaveProperty("full_output_path");
    const first = data(await callTool("process_result", { processId, lines: { from: 1, to: 1 } }));
    expect(first).toMatchObject({
      status,
      output: "",
      output_notice: expect.stringMatching(/unavailable/i),
    });
  },
);

it("replaces overlapping previews and streams progress only to a waiting caller", async () => {
  const ready = outputGate();
  const updates: string[] = [];
  const { callTool, data, runScript, cwd } = await open((pi) => {
    pi.on("tool_execution_update", (event) => {
      const text = event.partialResult.content[0]?.text;
      if (event.toolName === "bash" && text?.includes("21")) ready.resolve();
      if (event.toolName === "process_result" && text) updates.push(text);
    });
  });
  const gate = (name: string) => `for i in {1..200}; do [ -f ${name} ] && break; sleep .02; done`;
  const command = `printf '%s\\n' {1..21}; ${gate("next")}; printf '22\\n' >&2; ${gate("finish")}; echo done`;
  const { processId } = data(await callTool("process_start", { command }));
  try {
    await ready.promise;
    const live = data(await callTool("process_result", { processId }));
    expect(live).toMatchObject({
      status: "running",
      output: expect.stringMatching(/^2\n3\n.*20\n21$/s),
    });
    const script = await runScript(
      `return (await tools.process_result({ processId: "${processId}", lines: { from: 1, to: 2 } })).output`,
    );
    expect(script.content.at(-1)).toMatchObject({ text: "1\n2" });
    await writeFile(join(cwd, "next"), "");
    const waiting = callTool("process_result", { processId, wait: true, lines: { last: 2 } });
    await expect.poll(() => updates.some((text) => text.endsWith("21\n22"))).toBe(true);
    await writeFile(join(cwd, "finish"), "");
    const result = await waiting;
    expect(data(result)).toMatchObject({ status: "succeeded", output: "22\ndone" });
    expect(JSON.stringify(result.content)).not.toContain("21\\n22");
  } finally {
    await writeFile(join(cwd, "next"), "");
    await writeFile(join(cwd, "finish"), "");
  }
});

it("caps authorized hook-expanded pages from the requested start without splitting UTF-8", async () => {
  const { callTool, data } = await open((pi) => {
    pi.on("tool_result", (event) => {
      if (event.toolName === "bash")
        return {
          structuredContent: {
            output: "tail",
            truncated: true,
            full_output_path: "page",
            exit_code: 3,
          },
        };
      if (event.toolName === "read") return { structuredContent: `start${"€".repeat(400000)}` };
    });
  });
  const { processId } = data(await callTool("process_start", { command: "echo page > page" }));
  const result = data(
    await callTool("process_result", { processId, wait: true, lines: { from: 1 } }),
  );
  expect(result).toMatchObject({
    status: "failed",
    exit_code: 3,
    output_notice: expect.stringMatching(/incomplete/i),
  });
  if (!("output" in result) || typeof result.output !== "string") throw Error("missing page");
  expect(result.output.startsWith("start")).toBe(true);
  expect(result.output.endsWith("€")).toBe(true);
  expect(Buffer.byteLength(result.output)).toBeLessThanOrEqual(1024 * 1024);
});

it("reads older lines through session read, never through the terminal tail or a denied file", async () => {
  let deny = false;
  const { callTool, data, runScript } = await open((pi) => {
    pi.on("tool_call", (event) => {
      if (deny && event.toolName === "read") return { block: true, reason: "Denied by policy" };
    });
  });
  const command =
    "printf '%600000s\\n' head; echo middle; echo next; printf '%600000s\\n' pad; echo tail";
  const { processId } = data(await callTool("process_start", { command }));
  const lines = { from: 2, to: 3 };
  const page = await callTool("process_result", { processId, wait: true, lines });
  expect(data(page)).toMatchObject({
    output: "middle\nnext",
    status: "succeeded",
    full_output_path: expect.any(String),
  });
  const script = await runScript(
    `return (await tools.process_result({ processId: "${processId}", lines: { last: 1 } })).output`,
  );
  expect(script.content.at(-1)).toMatchObject({ text: "tail" });
  const tail = data(await callTool("process_result", { processId, lines: { last: 5 } }));
  expect("output_notice" in tail && tail.output_notice).toMatch(/incomplete/i);
  expect("output" in tail && String(tail.output).includes("bytes omitted")).toBe(false);
  const oversized = data(
    await callTool("process_result", { processId, lines: { from: 1, to: 1 } }),
  );
  expect(oversized).toMatchObject({ output: "", output_notice: expect.stringMatching(/exceeds/i) });
  const partial = data(await callTool("process_result", { processId, lines: { from: 2 } }));
  expect(partial).toMatchObject({
    output: "middle\nnext",
    output_notice: expect.stringMatching(/incomplete/i),
  });
  deny = true;
  const denied = await callTool("process_result", { processId, lines });
  expect(denied.isError).toBe(false);
  expect(data(denied)).toMatchObject({
    output: "",
    exit_code: 0,
    output_notice: expect.stringMatching(/denied/i),
  });
  expect(denied.content).toMatchObject([{ text: expect.stringMatching(/denied/i) }]);
});

it("starts open pages at the requested line under line and byte limits and diagnoses gaps", async () => {
  const { callTool, data } = await open();
  const command = "echo skip; printf '%s\\n' {1..2100}; printf '%60000s\\n' oversized; echo end";
  const { processId } = data(await callTool("process_start", { command }));
  const read = (from: number, to?: number) =>
    callTool("process_result", {
      processId,
      wait: true,
      lines: to === undefined ? { from } : { from, to },
    });
  const page = await read(2);
  expect(page.content).toMatchObject([
    { text: expect.stringMatching(/truncated.*\n1\n2\n.*\n2000$/s) },
  ]);
  expect(data(page)).toMatchObject({ output: expect.stringMatching(/^1\n.*oversized\nend$/s) });
  const long = await read(2102);
  expect(long.content).toMatchObject([{ text: expect.stringMatching(/exceeds.*limit/i) }]);
  expect(JSON.stringify(long.content)).not.toContain("oversized");
  const partial = await read(2103, 2104);
  expect(data(partial)).toMatchObject({
    output: "end",
    output_notice: expect.stringMatching(/incomplete/i),
  });
  const missing = await read(2104);
  expect(data(missing)).toMatchObject({
    output: "",
    output_notice: expect.stringMatching(/unavailable/i),
    exit_code: 0,
  });
});

it("does not renumber a clipped live snapshot and drops its raw spill after filtering", async () => {
  const ready = outputGate();
  const { callTool, data, cwd } = await open((pi) => {
    pi.on("tool_execution_update", (event) => {
      if (event.toolName === "bash" && event.partialResult.content[0]?.text?.includes("3000"))
        ready.resolve();
    });
    pi.on("tool_result", (event) => {
      if (event.toolName === "bash")
        return { structuredContent: { output: "filtered", exit_code: 0 } };
    });
  });
  const command =
    "printf '%s\\n' {1..3000}; for i in {1..200}; do [ -f release ] && break; sleep .02; done";
  const { processId } = data(await callTool("process_start", { command }));
  try {
    await ready.promise;
    const tail = data(await callTool("process_result", { processId, lines: { from: 2999 } }));
    expect(tail).toMatchObject({
      output: "2999\n3000",
      truncated: true,
      full_output_path: expect.any(String),
    });
    const first = data(await callTool("process_result", { processId, lines: { from: 1, to: 25 } }));
    expect(first).toMatchObject({ output: expect.stringMatching(/^1\n2\n.*24\n25$/s) });
  } finally {
    await writeFile(join(cwd, "release"), "");
  }
  const done = data(
    await callTool("process_result", { processId, wait: true, lines: { from: 1 } }),
  );
  expect(done).toMatchObject({ output: "filtered" });
  expect(done).not.toHaveProperty("full_output_path");
});

it("bounds oversized post-hook output and never reads a path printed by a failed spill", async () => {
  let reads = 0;
  const { callTool, data } = await open((pi) => {
    pi.on("tool_call", (event) => {
      if (event.toolName === "read") reads++;
    });
    pi.on("tool_result", (event) => {
      if (event.toolName === "bash")
        return {
          structuredContent: {
            output: `${"x".repeat(1_100_000)}\n[Full output: /tmp/not-a-spill]\ntail`,
            exit_code: 0,
            full_output_error: "disk full",
          },
        };
    });
  });
  const { processId } = data(await callTool("process_start", { command: "true" }));
  const result = data(await callTool("process_result", { processId, wait: true }));
  if (!("output" in result) || typeof result.output !== "string") throw new Error("Missing output");
  expect(Buffer.byteLength(result.output)).toBeLessThanOrEqual(1024 * 1024);
  const page = data(await callTool("process_result", { processId, lines: { from: 1 } }));
  expect(page).toMatchObject({
    output: "",
    exit_code: 0,
    output_notice: expect.stringContaining("disk full"),
  });
  expect(reads).toBe(0);
});

it("rejects blank and malformed commands before Bash", async () => {
  const { callTool } = await open();
  expect((await callTool("process_start", { command: " \t\n " })).isError).toBe(true);
  expect((await callTool("process_start", { command: "true", typo: 42 })).isError).toBe(true);
});

it("recovers a failed script's launch after compaction without listing its log", async () => {
  const { callTool, runScript, session, data } = await open();
  const script = await runScript(`
    await tools.process_start({ command: "printf secret; exit 4", label: "recover" });
    throw new Error("lost ID");
  `);
  expect(script.isError).toBe(true);
  session.sessionManager.appendCompaction("summary only", null, 100);
  const list = await runScript("return JSON.stringify(await tools.process_list({}))");
  const block = list.content.at(-1);
  if (block?.type !== "text") throw new Error("Missing list");
  expect(list.isError, block.text).toBe(false);
  const schema = session.getToolDefinition("process_list")?.outputSchema;
  if (!schema) throw new Error("Missing list schema");
  const parsed = JSON.parse(block.text);
  expect(Value.Check(schema, parsed)).toBe(true);
  const { processes: entries } = parsed;
  expect(entries).toMatchObject([{ label: "recover", elapsedMs: expect.any(Number) }]);
  const processId = entries[0].processId;
  expect(data(await callTool("process_result", { processId, wait: true }))).toMatchObject({
    exit_code: 4,
    output: "secret",
  });
  const result = await callTool("process_list", {});
  expect(result.content).toMatchObject([{ text: expect.stringMatching(/failed.*exit_code=4/) }]);
  expect(JSON.stringify(result.content)).not.toContain("secret");
  expect((await callTool("process_list", { extra: true })).isError).toBe(true);
});

it("preserves older outcomes and reports unavailable previews if session storage fails", async () => {
  const { callTool, data, cwd } = await open();
  vi.stubEnv("TMPDIR", join(cwd, "missing", "tmp"));
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const first = data(await callTool("process_start", { command: "echo output; exit 3" }));
  await callTool("process_result", { processId: first.processId, wait: true });
  for (let n = 0; n < 10; n++) {
    const { processId } = data(await callTool("process_start", { command: "echo later" }));
    await callTool("process_result", { processId, wait: true });
  }
  expect(data(await callTool("process_result", { processId: first.processId }))).toMatchObject({
    status: "failed",
    exit_code: 3,
    output_notice: expect.stringMatching(/unavailable/i),
  });
});

it("limits finished summaries by settlement order without expiring older IDs or hiding active work", async () => {
  const { runScript, callTool, data } = await open((pi) => {
    pi.on("tool_result", (event) => {
      if (
        event.toolName === "bash" &&
        typeof event.input.command === "string" &&
        event.input.command.startsWith("printf hidden")
      )
        return {
          structuredContent: {
            output: event.input.command.replace("printf hidden", "filtered"),
            exit_code: 0,
          },
        };
    });
  });
  const script = await runScript(`
    const live = await tools.process_start({ command: "sleep 5" });
    const ids = [];
    for (let n = 0; n < 12; n++) {
      const { processId } = await tools.process_start({ command: "printf hidden"+n, label: String(n) });
      ids.push(processId);
      await tools.process_result({ processId, wait: true });
    }
    const list = await tools.process_list({});
    await tools.process_stop({ processId: live.processId });
    return JSON.stringify({ ids, live, list });
  `);
  const block = script.content.at(-1);
  if (block?.type !== "text") throw new Error("Missing list");
  expect(script.isError, block.text).toBe(false);
  const { ids, live, list } = JSON.parse(block.text);
  expect(list.processes.map((entry: { processId: string }) => entry.processId)).toEqual([
    live.processId,
    ...ids.slice(2).reverse(),
  ]);
  expect(JSON.stringify(list)).not.toContain("hidden");
  for (const n of [0, 1, 0]) {
    expect(data(await callTool("process_result", { processId: ids[n] }))).toMatchObject({
      output: `filtered${n}`,
      exit_code: 0,
    });
  }
});

it("stops a failed script's command off branch and isolates handles even in the same directory", async () => {
  const { callTool, session, cwd, runScript, data } = await open();
  const before = session.sessionManager.appendCustomEntry("before", {});
  const failed = await runScript(`
    await tools.process_start({ command: "printf private; sleep 4", label: "exclusive" });
    throw new Error("after acceptance");
  `);
  expect(failed.isError).toBe(true);
  const original = session.sessionManager.getLeafId();
  if (!original) throw new Error("Missing launch branch");
  const block = (
    await runScript("return (await tools.process_list({})).processes[0].processId")
  ).content.at(-1);
  if (block?.type !== "text") throw new Error("Missing handle");
  const processId = block.text;
  expect(data(await callTool("process_result", { processId }))).toMatchObject({ processId });
  const other = await createOfflineSession({
    cwd,
    bindings: { mode: "rpc" },
    extensionFactories: [processes],
  });
  onTestFinished(() => other.dispose());
  await session.navigateTree(before);
  for (const invoke of [callTool, other.callTool]) {
    expect((await invoke("process_list", {})).content).toMatchObject([{ text: "No processes" }]);
    for (const name of ["process_result", "process_stop"]) {
      const denied = await invoke(name, { processId });
      expect(denied.isError).toBe(true);
      expect(denied.content).toMatchObject([{ text: "Unknown process" }]);
    }
  }
  await session.navigateTree(original);
  expect(data(await callTool("process_result", { processId, wait: true }))).toMatchObject({
    processId,
    status: "canceled",
  });
});

it("releases a parent-aborted wait even while Bash startup is blocked", async () => {
  const waiting = outputGate();
  const gate = outputGate();
  const { callTool, session, data, cwd } = await open((pi) => {
    pi.on("tool_call", async (event) => {
      if (event.toolName === "bash") await gate.promise;
    });
    pi.on("tool_execution_update", (event) => {
      if (event.toolName === "process_result") waiting.resolve();
    });
  });
  const { processId } = data(await callTool("process_start", { command: "touch unwanted" }));
  const result = callTool("process_result", { processId, wait: true }).catch(() => undefined);
  try {
    await waiting.promise;
    const timeout = setTimeout(gate.resolve, 1500);
    try {
      await session.abort();
      await result;
      expect(data(await callTool("process_result", { processId }))).toMatchObject({
        status: "stopping",
      });
    } finally {
      clearTimeout(timeout);
    }
  } finally {
    gate.resolve();
  }
  expect(data(await callTool("process_result", { processId, wait: true }))).toMatchObject({
    status: "canceled",
  });
  expect(existsSync(join(cwd, "unwanted"))).toBe(false);
});

it("awaits blocked startup and terminates an ordinary Bash child on teardown", async () => {
  const { cwd } = await open();
  const gate = outputGate();
  const blocked = outputGate();
  const closing = outputGate();
  const ready = outputGate();
  const owner = await createOfflineSession({
    cwd,
    bindings: { mode: "rpc" },
    extensionFactories: [
      (pi) => {
        pi.on("session_shutdown", () => closing.resolve());
        pi.on("tool_execution_update", (event) => {
          if (event.toolName === "bash" && event.partialResult.content[0]?.text === "ready")
            ready.resolve();
        });
        pi.on("tool_call", async (event) => {
          if (event.toolName === "bash" && event.input.command === "touch unwanted") {
            blocked.resolve();
            await gate.promise;
          }
        });
      },
      processes,
    ],
  });
  onTestFinished(() => owner.dispose());
  try {
    await owner.callTool("process_start", {
      command: "sh -c 'printf ready; sleep 0.6; touch survived' & wait",
    });
    await ready.promise;
    await owner.callTool("process_start", { command: "touch unwanted" });
    await blocked.promise;
    let disposed = false;
    const shutdown = owner.dispose().then(() => {
      disposed = true;
    });
    await closing.promise;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(disposed).toBe(false);
    gate.resolve();
    await shutdown;
    await new Promise<void>((resolve) => setTimeout(resolve, 700));
    expect(existsSync(join(cwd, "unwanted"))).toBe(false);
    expect(existsSync(join(cwd, "survived"))).toBe(false);
  } finally {
    gate.resolve();
  }
});
