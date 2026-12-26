import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionFactory, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { type Component, KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";
import { makeCtx } from "@mrclrchtr/supi-test-utils";
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { Type } from "typebox";
import { expect, it, onTestFinished, vi } from "vitest";
import processes from "../../src/extension.ts";

async function open(...extensions: ExtensionFactory[]) {
  let component: Component | undefined;
  let screen = "";
  let widget = "";
  const requestRender = () => {
    screen = component?.render(160).join("\n") ?? "";
  };
  const uiContext = makeCtx({}, { theme: "marked" }).ui as unknown as ExtensionUIContext;
  uiContext.setWidget = (_key, lines) => {
    widget = Array.isArray(lines) ? lines.join("\n") : "";
  };
  uiContext.custom = async (factory) =>
    new Promise((resolve) => {
      const tui = { terminal: { rows: 14 }, requestRender };
      const keys = new KeybindingsManager(TUI_KEYBINDINGS);
      const view = factory(tui as never, uiContext.theme, keys as never, (value) => {
        component = undefined;
        requestRender();
        resolve(value);
      });
      void Promise.resolve(view).then((view) => {
        component = view;
        requestRender();
      });
    });
  const offline = await createOfflineSession({
    bindings: { mode: "tui", uiContext },
    extensionFactories: [processes, ...extensions],
  });
  onTestFinished(() => offline.dispose());
  return {
    ...offline,
    show: () => offline.session.prompt("/supi-processes"),
    screen: () => screen,
    widget: () => widget,
    key: (data: string) => component?.handleInput?.(data),
  };
}

it("renders direct tool status with a diagnostic preview but no log in stored details", async () => {
  const { session, callTool } = await open();
  const start = { command: "echo private; exit 7", label: "Failure probe", timeout: 720 };
  const launch = await callTool("process_start", start);
  const block = launch.content[0];
  if (block.type !== "text") throw Error("missing launch");
  const processId = block.text.split(" ")[0];
  const theme = makeCtx({}, { theme: "marked" }).ui.theme as unknown as ExtensionUIContext["theme"];
  const render = (result: typeof launch, expanded = false) => {
    const tool = session.getToolDefinition(result.toolName);
    if (!tool?.renderResult || !tool.renderCall) throw Error("missing process renderer");
    const args = result === launch ? start : { processId };
    const context = { isError: result.isError, args, expanded } as never;
    const header = tool.renderCall(args, theme, context).render(100).join("");
    expect(header).toContain("Process ");
    const body = tool
      .renderResult(
        { ...result, details: result.details },
        { expanded, isPartial: false },
        theme,
        context,
      )
      .render(320)
      .join("\n");
    return `${header}\n${body}`;
  };
  const compact = render(launch);
  expect(compact).toContain(processId.slice(0, 8));
  expect(compact).not.toContain(processId);
  expect(compact).toContain(start.command);
  expect(compact).toContain("timeout 12m");
  const expandedLaunch = render(launch, true);
  expect(expandedLaunch).toContain(start.command);
  expect(expandedLaunch).toContain(processId);
  expect(expandedLaunch.match(/Starting/g)).toHaveLength(1);
  expect(expandedLaunch.match(/Failure probe/g)).toHaveLength(1);
  const result = await callTool("process_result", { processId, wait: true });
  expect(render(result)).toMatch(/\[error\].*Failed.*exit 7/);
  expect(render(result)).toContain("private");
  expect(render(result)).toContain(start.label);
  expect(JSON.stringify(result.details)).not.toContain("private");
  expect(render(result, true)).toContain("private");
  const canceled = { ...result, details: { processId, status: "canceled" } };
  expect(canceled.isError).toBe(true);
  for (const expanded of [false, true]) {
    const row = render(canceled, expanded);
    expect(row).toContain("[muted]Canceled");
    if (expanded) expect(row).toContain("private");
    else expect(row).not.toContain("private");
  }
  expect(render(await callTool("process_stop", { processId }))).toContain("Failed");
  expect(render(await callTool("process_list", {}))).toContain(start.label);
  expect(render(await callTool("process_stop", { processId: "unknown" }))).toMatch(/error/i);
});

it("follows a bounded live tail while idle and closes without stopping or adding messages", async () => {
  const { callTool, runScript, session, cwd, show, screen, widget, key } = await open();
  const launch = await runScript(`
    return (await tools.process_start({
      label: "build",
      command: "echo early; while [ ! -f go ]; do sleep .05; done; seq 1 80; echo latest; sleep 20",
    })).processId;
  `);
  const result = launch.content.at(-1);
  if (result?.type !== "text") throw new Error("Missing process ID");
  const processId = result.text;
  const before = session.messages.slice();
  await vi.waitFor(() => expect(widget()).toContain("running"), { timeout: 3000 });
  expect(widget()).toContain(processId.slice(0, 8));
  expect(widget()).toMatch(/\d+s.*output.*\d+s/);
  const closed = show();
  await vi.waitFor(() => expect(screen()).toContain("build"));
  key("\r");
  expect(screen()).toContain("early");
  await writeFile(join(cwd, "go"), "");
  await vi.waitFor(() => expect(screen()).toContain("latest"), { timeout: 3000 });
  expect(screen()).not.toContain("early");
  expect(screen().split("\n").length).toBeLessThanOrEqual(14);
  key("\x1b");
  key("\x1b");
  await closed;
  expect(session.messages).toEqual(before);
  expect(JSON.stringify((await callTool("process_result", { processId })).content)).toContain(
    "running",
  );
});

it("shows late output activity when returning to a stopping process's branch", async () => {
  let finish: (() => void) | undefined;
  const { callTool, session, widget, show, screen, key } = await open((pi) => {
    pi.registerTool({
      name: "bash",
      label: "Bash",
      description: "Bash with output during shutdown",
      parameters: Type.Object({ command: Type.String(), timeout: Type.Optional(Type.Number()) }),
      outputSchema: Type.Object({ output: Type.String(), exit_code: Type.Number() }),
      async execute(_id, _args, signal, onUpdate) {
        signal?.addEventListener("abort", () => {
          onUpdate?.({ content: [{ type: "text", text: "cleaning up" }], details: undefined });
        });
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        throw new Error("Command aborted");
      },
    });
  });
  const before = session.sessionManager.appendCustomEntry("before", {});
  try {
    await callTool("process_start", { command: "build" });
    await vi.waitFor(() => expect(finish).toBeDefined());
    const after = session.sessionManager.appendCustomEntry("after", {});
    await session.navigateTree(before);
    expect(widget()).toBe("");
    await session.navigateTree(after);
    const closed = show();
    await vi.waitFor(() => expect(screen()).toContain("stopping"));
    key("\r");
    expect(screen()).toContain("cleaning up");
    expect(widget()).toMatch(/stopping.*output \d+s ago/);
    key("\x1b");
    key("\x1b");
    await closed;
  } finally {
    finish?.();
  }
});

it("stops only the selected process after rows move and never retargets a stale confirmation", async () => {
  const { callTool, session, show, screen, widget, key, dispose } = await open();
  const start = (label: string) =>
    callTool("process_start", { label, command: `echo log-${label}; sleep 20` });
  await start("sibling");
  const before = session.sessionManager.appendCustomEntry("before", {});
  await start("target");
  await start("other");
  const messages = session.messages.slice();
  const closed = show();
  await vi.waitFor(() => expect(screen()).toContain("other"));
  key("\x1b[B");
  key("\r");
  await vi.waitFor(() => expect(screen()).toContain("log-target"), { timeout: 3000 });
  key("x");
  key("y");
  await vi.waitFor(() => expect(screen()).toContain("canceled"), { timeout: 3000 });
  key("x");
  key("y");
  key("\x1b");
  expect(screen()).toMatch(/→.*\[accent\]canceled.*target/);
  expect(screen()).toMatch(/running.*other/);
  expect(session.messages).toEqual(messages);
  key("\x1b[A");
  key("\r");
  expect(screen()).toContain("log-other");
  key("x");
  await session.navigateTree(before);
  key("y");
  expect(screen()).not.toContain("other");
  expect(widget()).toMatch(/running.*sibling/);
  await dispose();
  await closed;
  expect(widget()).toBe("");
  expect(screen()).toBe("");
});
