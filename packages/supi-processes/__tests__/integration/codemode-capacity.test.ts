import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import {
  createSettingsContributionCollector,
  SUPI_SETTINGS_COLLECT_EVENT,
} from "@mrclrchtr/supi-core/settings";
import { makeCtx, markSupiProjectTrusted } from "@mrclrchtr/supi-test-utils";
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { expect, it, onTestFinished, vi } from "vitest";
import processes from "../../src/extension.ts";

async function open(cwd?: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const settings = createSettingsContributionCollector();
  const ids = new Map<string, string>();
  const warnings: string[] = [];
  const uiContext = makeCtx().ui as unknown as ExtensionUIContext;
  uiContext.notify = (message) => {
    warnings.push(message);
  };
  const offline = await createOfflineSession({
    cwd,
    bindings: { mode: "rpc", uiContext },
    extensionFactories: [
      processes,
      (pi) => {
        pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, settings);
        pi.on("tool_result", (event) => {
          const value = event.structuredContent;
          if (
            event.toolName === "process_start" &&
            value &&
            typeof value === "object" &&
            "processId" in value &&
            typeof value.processId === "string"
          )
            ids.set(event.toolCallId, value.processId);
        });
        pi.on("tool_call", async (event) => {
          if (event.toolName === "bash" && event.parentToolCallId) await gate;
        });
      },
    ],
  });
  onTestFinished(async () => {
    release();
    await offline.dispose();
  });
  async function start(command: string) {
    const result = await offline.callTool("process_start", { command });
    const id = ids.get(result.toolCallId);
    if (!id) throw new Error(JSON.stringify(result.content));
    return id;
  }
  return { ...offline, release, settings, start, warnings };
}

it("applies trusted limits live without canceling work or sharing slots across sessions", async () => {
  const { cwd, callTool, settings, start, release } = await open();
  vi.stubEnv("PI_CODING_AGENT_DIR", cwd);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const module = settings.result().modules.find(({ id }) => id === "processes");
  if (!module) throw new Error("Missing processes settings");
  const fieldKey = "maxConcurrentProcesses";
  const set = (scope: "global" | "project", value: string) =>
    module.apply({ cwd, scope, fieldKey, action: { kind: "set", value } });
  for (const value of ["0", "-1", "1.5"]) await expect(set("global", value)).rejects.toThrow();
  await set("global", "1");
  await set("project", "2");
  const first = await start("true");
  const reject = async () => {
    const result = await callTool("process_start", { command: "touch unwanted" });
    expect(result.isError).toBe(true);
    return JSON.stringify(result.content);
  };
  expect(await reject()).toContain("1 starting");
  const sibling = await open(cwd);
  expect(sibling.warnings).toContainEqual(
    expect.stringMatching(/processes.maxConcurrentProcesses.*\/trust/),
  );
  sibling.release();
  const other = await sibling.start("true");
  expect((await sibling.callTool("process_result", { processId: other, wait: true })).isError).toBe(
    false,
  );

  markSupiProjectTrusted(cwd);
  const second = await start("exit 7");
  await module.apply({ cwd, scope: "project", fieldKey, action: { kind: "unset" } });
  expect(await reject()).toMatch(/limit 1.*2 starting/);
  await callTool("process_stop", { processId: first });
  await set("project", "2");
  expect(await reject()).toContain("1 stopping");
  await module.apply({ cwd, scope: "project", fieldKey, action: { kind: "unset" } });
  release();
  const collect = (processId: string) => callTool("process_result", { processId, wait: true });
  expect(JSON.stringify((await collect(first)).content)).toContain("canceled");
  expect(JSON.stringify((await collect(second)).content)).toContain("exit_code=7");
  expect((await collect(await start("test ! -e unwanted"))).isError).toBe(false);
});

it("reserves eight slots before Bash approval and never queues a rejected Codemode start", async () => {
  const { runScript, callTool, cwd, release } = await open();
  const burst = await runScript(`
    return JSON.stringify(await Promise.all(Array.from({ length: 10 }, async (_, i) => {
      try {
        return await tools.process_start({ command: "echo " + i + " >> runs", label: String(i) });
      } catch (error) {
        return { error: String(error) };
      }
    })));
  `);
  expect(burst.isError, JSON.stringify(burst.content)).toBe(false);
  const block = burst.content.at(-1);
  if (block?.type !== "text") throw new Error("Missing Codemode output");
  const starts: { processId: string; label: string; error?: string }[] = JSON.parse(block.text);
  const accepted = starts.filter((start) => start.processId);
  expect(accepted).toHaveLength(8);
  expect(starts.filter((start) => start.error)).toEqual([
    { error: expect.stringMatching(/8 starting/) },
    { error: expect.stringMatching(/8 starting/) },
  ]);
  release();
  for (const { processId } of accepted)
    expect((await callTool("process_result", { processId, wait: true })).isError).toBe(false);
  const runs = (await readFile(join(cwd, "runs"), "utf8")).trim().split("\n");
  expect(runs).toHaveLength(8);
  expect(runs).toEqual(expect.arrayContaining(accepted.map((start) => start.label)));
});
