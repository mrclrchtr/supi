import type { ToolRenderers } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { createMarkedTheme, createPiMock } from "@mrclrchtr/supi-test-utils";
import { expect, it } from "vitest";
import bashCompact from "../../src/bash-compact.ts";

type Context = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];
const theme = createMarkedTheme() as never;
const land = "node bin/devkit.mjs land --compact";

function row(command: string) {
  const pi = createPiMock();
  bashCompact(pi);
  const resolve = pi.toolRenderers[0] as (name: string, next: () => ToolRenderers) => ToolRenderers;
  const renderer = resolve("bash", () => ({
    renderCall: (args) => new Text((args as { command: string }).command, 0, 0),
    renderResult: (result) =>
      new Text(result.content[0]?.type === "text" ? result.content[0].text : "", 0, 0),
  }));
  const state = {};
  return (overrides: Partial<Context> = {}) => {
    const ctx: Context = {
      args: { command },
      toolCallId: "t1",
      invalidate() {},
      lastComponent: undefined,
      state,
      cwd: "/repos/devkit-wt1",
      executionStarted: true,
      argsComplete: true,
      isPartial: true,
      expanded: false,
      showImages: false,
      isError: false,
      outputPad: 1,
      durationMs: undefined,
      keyText: () => "ctrl+o",
      keyHint: (_key, description) => description,
      ...overrides,
    };
    const call = renderer.renderCall!({ command }, theme, ctx);
    const output = renderer.renderResult!(
      { content: [{ type: "text", text: "checks passed" }], details: undefined },
      ctx,
      theme,
      ctx,
    );
    return [...call.render(100), ...output.render(100)].map((line) => line.trimEnd()).join("\n");
  };
}

it.each([land, "pnpm exec devkit land --expect 1", "devkit land"])(
  "shows the current worktree on replay: %s",
  (command) => {
    const replay = row(command)({ executionStarted: false, argsComplete: false, isPartial: false });
    expect(replay).toContain("devkit-wt1");
    expect(replay).toContain("✓");
  },
);

it("keeps the original call until execution and restores both slots on expansion", () => {
  const render = row(land);
  expect(render({ executionStarted: false, argsComplete: false })).toContain(land);
  expect(render()).not.toContain(land);
  const expanded = render({ expanded: true });
  expect(expanded).toContain(land);
  expect(expanded).toContain("checks passed");
  expect(render({ isPartial: false })).not.toContain("checks passed");
  expect(render({ expanded: true, isPartial: false })).toContain(land);
});

it.each([
  `${land} && git push`,
  `${land}\necho done`,
  `${land} | tee log`,
  `${land} > log`,
  `cd "$(pwd)" && ${land}`,
  "devkit land --dry-run",
  'devkit land --each "pnpm test"',
  "devkit land --expect $(echo 1)",
  "git status",
])("keeps the Bash view for %s", (command) => {
  const original = row(command)();
  expect(original).toContain(command);
  expect(original).toContain("checks passed");
});

it("shows the target and waits for a final result even when checks report success", () => {
  const render = row(`cd ../devkit-wt2 && ${land}`);
  const running = render();
  expect(running).toContain("devkit land");
  expect(running).toContain("devkit-wt2");
  expect(running).toContain("⠋");
  expect(running).not.toContain("checks passed");
  expect(render({ isPartial: false, isError: true })).toContain("✗");
});
