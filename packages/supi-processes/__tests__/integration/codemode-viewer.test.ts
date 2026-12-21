import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { type Component, KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";
import { makeCtx } from "@mrclrchtr/supi-test-utils";
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { expect, it, onTestFinished, vi } from "vitest";
import { processes } from "../../src/processes.ts";

async function open() {
  let component: Component | undefined;
  let screen = "";
  let widget = "";
  const requestRender = () => {
    screen = component?.render(100).join("\n") ?? "";
  };
  const uiContext = makeCtx().ui as unknown as ExtensionUIContext;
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
    extensionFactories: [processes],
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
  expect(screen()).toMatch(/→.*canceled.*target/);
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
