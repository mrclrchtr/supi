import { writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { answerAgentRunChildQueries } from "@mrclrchtr/supi-core/session";
import patches from "@mrclrchtr/supi-pi-patches/extension";
import { createMarkedTheme } from "@mrclrchtr/supi-test-utils";
import {
  createOfflineSession,
  type OfflineSession,
  type OfflineSessionOptions,
} from "@mrclrchtr/supi-test-utils/session";
import { Value } from "typebox/value";
import { expect, it, onTestFinished, vi } from "vitest";
import extension from "../../src/extension.ts";

async function open(options: Partial<OfflineSessionOptions> = {}) {
  const offline = await createOfflineSession({ extensionFactories: [extension], ...options });
  onTestFinished(offline.dispose);
  return offline;
}

type ScriptResult = Awaited<ReturnType<OfflineSession["runScript"]>>;

function output(result: ScriptResult) {
  return result.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}

function returned(result: ScriptResult) {
  const text = output(result);
  expect(result.isError, text).toBe(false);
  const json = text.split("\n").find((line) => line.startsWith("{"));
  if (!json) throw new Error(text);
  return JSON.parse(json);
}

it("runs Bash calls in parallel under their batch parent and returns silent exits and blocks in input order", async () => {
  const offline = await open({
    extensionFactories: [
      extension,
      patches,
      (pi) => {
        pi.on("tool_call", (event) => {
          if (event.toolName === "bash" && event.input.command === "echo blocked") {
            return { block: true, reason: "private refusal" };
          }
        });
      },
    ],
  });
  const calls: { name: string; id: string; parent?: string }[] = [];
  offline.session.subscribe((event) => {
    if (event.type === "tool_execution_start") {
      calls.push({ name: event.toolName, id: event.toolCallId, parent: event.parentToolCallId });
    }
    // Release the first command only after the second has finished, without timing assumptions.
    if (
      event.type === "tool_execution_end" &&
      event.toolName === "bash" &&
      event.result.structuredContent?.exit_code === 7
    ) {
      writeFileSync(join(offline.cwd, "ready"), "");
    }
  });
  const result = await offline.runScript(`
    return JSON.stringify(await tools.bash_batch({ commands: [
      { command: "while [ ! -f ready ]; do sleep 0.02; done", timeout: 3, label: "first" },
      "exit 7", "echo blocked", "printf sibling"
    ] }));
  `);
  expect(returned(result).results).toMatchObject([
    { index: 0, label: "first", status: "executed", exit_code: 0 },
    { index: 1, status: "executed", exit_code: 7 },
    { index: 2, status: "rejected" },
    { index: 3, status: "executed", exit_code: 0, output: "sibling" },
  ]);
  const batch = calls.find((call) => call.name === "bash_batch");
  const renderer = offline.session.extensionRunner.resolveToolRenderers("codemode", () =>
    offline.session.getToolDefinition("codemode"),
  )?.renderResult;
  const rows = renderer?.(
    { content: result.content, details: result.details },
    { expanded: false, isPartial: false },
    createMarkedTheme() as never,
    { state: {}, cwd: offline.cwd, keyText: () => "ctrl+o" } as never,
  ).render(200);
  expect(rows?.join("\n")).toMatch(/4 commands · 2 failed.*exit 7.*rejected/s);
  expect(rows?.join("\n")).toContain("[warning]⚠");
  expect(rows?.join("\n")).toContain("1 call");
  expect(batch?.parent).toBe(result.toolCallId);
  expect(calls.filter((call) => call.name === "bash").map((call) => call.parent)).toEqual(
    Array(4).fill(batch?.id),
  );
  expect(output(result)).not.toMatch(/Bash diagnostics|echo blocked|exit 7|private refusal/);
});

it("keeps compact previews and readable full output for both batch clipping and Pi truncation", async () => {
  const offline = await open();
  vi.stubEnv("TMPDIR", offline.cwd);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const result = await offline.runScript(`
    return JSON.stringify(await tools.bash_batch({ commands: [
      "printf '%0600d' 0", "printf '%01100000d' 0; exit 9"
    ] }));
  `);
  const { results } = returned(result);
  expect(results).toMatchObject([
    { exit_code: 0, clipped: true, output: "0".repeat(500), truncated: false },
    { exit_code: 9, clipped: true, output: "0".repeat(2000), truncated: true },
  ]);
  expect(await readFile(results[0].full_output_path, "utf8")).toBe("0".repeat(600));
  expect(await readFile(results[1].full_output_path, "utf8")).toBe("0".repeat(1_100_000));
});

it("lets scripts select the last issue paragraph and a count without returning the body", async () => {
  const offline = await open();
  let batch: unknown;
  offline.session.subscribe((event) => {
    if (event.type === "tool_execution_end" && event.toolName === "bash_batch") {
      batch = event.result.structuredContent;
    }
  });
  const result = await offline.runScript(`
    const { results } = await tools.bash_batch({ output: "full", commands: [
      "printf 'Context: %0600d\\n\\nAcceptance: keep exits' 0", "printf 3"
    ] });
    if (results.some(r => r.status !== "executed" || r.exit_code !== 0 || r.clipped || r.truncated || r.full_output_error)) throw Error("Incomplete batch");
    return JSON.stringify({ last: results[0].output.split("\\n\\n").at(-1), count: Number(results[1].output) });
  `);
  expect(returned(result)).toEqual({ last: "Acceptance: keep exits", count: 3 });
  expect(output(result)).not.toContain("Context:");
  const schema = offline.session.getToolDefinition("bash_batch")?.outputSchema;
  if (!schema) throw new Error("Missing registered bash_batch outputSchema");
  expect(Value.Check(schema, batch)).toBe(true);
  expect(JSON.parse(JSON.stringify(batch))).toEqual(batch);
});

it("shares full output equally and saves oversized nonzero exits without splitting Unicode", async () => {
  const offline = await open();
  vi.stubEnv("TMPDIR", offline.cwd);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const result = await offline.runScript(`
    const { results } = await tools.bash_batch({
      output: "full",
      commands: Array(8).fill("printf '%016383d🚀' 0; exit 7")
    });
    return JSON.stringify({ items: results.map(({ output, ...item }) => ({
      ...item, length: output.length, last: output.at(-1)
    })) });
  `);
  const { items } = returned(result);
  expect(items).toHaveLength(8);
  for (const item of items) {
    expect(item).toMatchObject({
      status: "executed",
      exit_code: 7,
      length: 16383,
      last: "0",
      clipped: true,
      truncated: false,
    });
    expect(await readFile(item.full_output_path, "utf8")).toBe(`${"0".repeat(16383)}🚀`);
  }
});

it("rejects invalid timeouts without losing other commands", async () => {
  const offline = await open();
  const result = await offline.runScript(`return JSON.stringify(await tools.bash_batch({ commands: [
    {command:"true",timeout:0}, {command:"true",timeout:3000000}, "true"
  ] }));`);
  expect(returned(result).results).toMatchObject([
    { status: "rejected" },
    { status: "rejected" },
    { status: "executed", exit_code: 0 },
  ]);
});

it("uses callable Bash in an ambient Codemode-only session and isolates command timeouts", async () => {
  const offline = await open({
    settings: { codemode: { mode: "only" } },
    extensionFactories: [
      (pi) => {
        answerAgentRunChildQueries(pi.events);
      },
      extension,
    ],
  });
  const declared: string[] = [];
  const result = await offline.runScript(
    `return JSON.stringify(await tools.bash_batch({ commands: [
      { command: "sleep 3", timeout: 1 }, "printf done"
    ] }));`,
    {
      onRequest: ({ messages }) => {
        for (const message of messages) {
          if (message.role === "system")
            declared.push(...(message.toolsAdded ?? []).map((tool) => tool.name));
        }
      },
    },
  );
  expect(declared).toContain("codemode");
  expect(declared).not.toContain("bash");
  expect(declared).not.toContain("bash_batch");
  expect(returned(result).results).toMatchObject([
    { status: "failed", reason: "timeout" },
    { status: "executed", exit_code: 0, output: "done" },
  ]);
});

it("cannot use the helper to bypass a session without Bash", async () => {
  const offline = await open({ settings: { defaultTools: ["codemode"] } });
  expect(offline.session.getCallableToolNames()).not.toContain("bash");
  const result = await offline.runScript(
    `return JSON.stringify(await tools.bash_batch({ commands: ["printf bypass"] }));`,
  );
  expect(returned(result).results).toMatchObject([{ status: "rejected" }]);
});

it("keeps completed items on the nested batch but cannot return them through an aborted script", async () => {
  const offline = await open();
  let partial: unknown;
  offline.session.subscribe((event) => {
    if (event.type !== "tool_execution_end") return;
    if (event.toolName === "bash" && !event.isError) void offline.session.abort();
    if (event.toolName === "bash_batch") partial = event.result.structuredContent;
  });
  const result = await offline.runScript(`
    text("before batch");
    return await tools.bash_batch({ commands: ["printf completed-item", "sleep 3"] });
  `);
  expect(result.isError).toBe(true);
  expect(output(result)).toContain("before batch");
  expect(output(result)).toContain("Script aborted");
  expect(output(result)).not.toContain("completed-item");
  await vi.waitFor(() =>
    expect(partial).toMatchObject({
      aborted: true,
      results: [
        { status: "executed", output: "completed-item" },
        { status: "failed", reason: "aborted" },
      ],
    }),
  );
});
