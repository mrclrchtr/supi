import type { ToolRenderers } from "@earendil-works/pi-coding-agent";
import { Text, visibleWidth } from "@earendil-works/pi-tui";
import { RUNNING_PREVIEW } from "@mrclrchtr/supi-core/running-preview";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { expect, it, vi } from "vitest";
import bashCompact from "../../src/bash-compact.ts";

type Context = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];
const theme = { fg: (_color: string, value: string) => value } as never;
const land = "node bin/devkit.mjs land --compact";

function resolver() {
  const pi = createPiMock();
  bashCompact(pi);
  return pi.toolRenderers[0] as (name: string, next: () => ToolRenderers) => ToolRenderers;
}

it("leaves other tools' renderers untouched", () => {
  const native = {
    renderCall: () => new Text("read", 0, 0),
    renderResult: () => new Text("result", 0, 0),
  };
  expect(resolver()("read", () => native)).toBe(native);
});

function row(command: string) {
  let nativeCall: Text | undefined;
  let nativeResult: Text | undefined;
  let lastCall: Context["lastComponent"];
  let lastResult: Context["lastComponent"];
  const renderer = resolver()("bash", () => ({
    renderCall(args, _theme, ctx) {
      expect(ctx.lastComponent).toBe(nativeCall);
      nativeCall = new Text((args as { command: string }).command, 0, 0);
      return nativeCall;
    },
    renderResult(result, _options, _theme, ctx) {
      expect(ctx.lastComponent).toBe(nativeResult);
      nativeResult = new Text(
        result.content[0]?.type === "text" ? result.content[0].text : "",
        0,
        0,
      );
      return nativeResult;
    },
  }));
  const state = {};
  return (overrides: Partial<Context> = {}, width = 100) => {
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
    lastCall = renderer.renderCall!({ command }, theme, { ...ctx, lastComponent: lastCall });
    lastResult = renderer.renderResult!(
      { content: [{ type: "text", text: "checks passed" }], details: undefined },
      ctx,
      theme,
      { ...ctx, lastComponent: lastResult },
    );
    return [...lastCall.render(width), ...lastResult.render(width)]
      .map((line) => line.trimEnd())
      .join("\n");
  };
}

it.each([land, "pnpm exec devkit land --expect 1", "devkit land"])(
  "shows the current directory only for live calls: %s",
  (command) => {
    const completed = row(command)({ isPartial: false });
    expect(completed).toContain("devkit-wt1");
    expect(completed).toContain("✓");
    const replay = row(command)({ executionStarted: false, argsComplete: false, isPartial: false });
    expect(replay).not.toContain("devkit-wt1");
  },
);

it("keeps a literal replay target but not a failure summary without execution evidence", () => {
  const command = `cd ../devkit-wt2 && ${land}`;
  const replay = { executionStarted: false, argsComplete: false, isPartial: false };
  expect(row(command)(replay)).toContain("✓");
  expect(row(command)({ ...replay, isError: true })).toContain(command);
});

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

it("uses simulated time only for the compact running Land view", () => {
  const render = row(land);
  const preview = { elapsedMs: 0, applied: false };
  const state = { [RUNNING_PREVIEW]: preview };
  expect(render({ state, expanded: true })).toContain(land);
  expect(preview.applied).toBe(false);
  expect(render({ state })).toMatch(/⠋.*0s/);
  preview.elapsedMs = 2000;
  expect(render({ state })).toMatch(/⠹.*2s/);
  const narrow = render({ state }, 26);
  expect(narrow).toMatch(/⠹.*devkit-wt1/);
  expect(narrow).not.toContain("2s");
  expect(preview.applied).toBe(true);
});

it("advances the spinner and elapsed time across expansion, then stops on completion", () => {
  vi.useFakeTimers();
  try {
    const render = row(land);
    expect(render()).toContain("0s");
    vi.advanceTimersByTime(1000);
    render({ expanded: true });
    vi.advanceTimersByTime(1000);
    const running = render();
    expect(running).toContain("2s");
    expect(running).not.toContain("⠋");
    const final = render({ isPartial: false });
    expect(final).toContain("✓");
    expect(final).not.toContain("2s");
  } finally {
    vi.useRealTimers();
  }
});

it.each([true, false])(
  "preserves the worktree number before the timer in a narrow row (partial: %s)",
  (isPartial) => {
    const render = row(`cd ../long-project-wt123 && ${land}`);
    const narrow = render({ isPartial }, 24);
    expect(visibleWidth(narrow)).toBeLessThanOrEqual(24);
    expect(narrow).toContain("devkit land");
    expect(narrow).toMatch(/l.*….*-wt123$/);
    expect(render({ isPartial }, 100)).toContain("long-project-wt123");
  },
);

it("shows the target and waits for a final result even when checks report success", () => {
  const render = row(`cd ../devkit-wt2 && ${land}`);
  const running = render();
  expect(running).toContain("devkit land");
  expect(running).toContain("devkit-wt2");
  expect(running).toContain("⠋");
  expect(running).not.toContain("checks passed");
  expect(render({ isPartial: false, isError: true })).toContain("✗");
});
