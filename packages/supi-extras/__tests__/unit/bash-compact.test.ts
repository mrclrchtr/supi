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
  return (
    overrides: Partial<Context> = {},
    width = 100,
    text = "checks passed",
    details?: unknown,
  ) => {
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
      { content: [{ type: "text", text }], details },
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
  "devkit land --jsonl --compact && git push",
  "devkit land --jsonl --expect $(echo 1)",
  "devkit land --jsonl --timeout $(echo 45)",
  "devkit land --jsonl --retries 2 --retries 3",
  "devkit land --jsonl\necho done",
  "devkit land --jsonl -- --compact",
  "devkit land --jsonl --each 'pnpm test'",
  'devkit land --jsonl --each "pnpm typecheck:ai && echo extra"',
  'devkit land --jsonl --each "pnpm typecheck:ai$(echo extra)"',
  'devkit land --jsonl --each "pnpm typecheck:ai" | tee log',
  'devkit land --each "pnpm typecheck:ai"',
  "git status",
])("keeps the Bash view for %s", (command) => {
  const original = row(command)();
  expect(original).toContain(command);
  expect(original).toContain("checks passed");
});

const structured = "pnpm exec devkit land --jsonl --compact --expect 1";
const phase = '{"v":1,"type":"phase","phase":"check","attempt":1}\n';
const landed = `{"v":1,"type":"result","outcome":"landed","commit":"${"a".repeat(40)}"}\n`;
const done = { isPartial: false };

it.each([
  `${structured} --each "pnpm typecheck:ai"`,
  "pnpm exec devkit land --jsonl --compact --expect 2 --each 'pnpm typecheck:ai' --timeout 45",
  `${structured} --retries 2 --each 'pnpm typecheck:ai'`,
])("shows the literal per-commit check with Land progress for %s", (command) => {
  const render = row(command);
  expect(render({}, 100, phase)).toMatch(/devkit-wt1.*check · attempt 1/);
  expect(render(done, 100, landed)).toMatch(/✓.*pnpm typecheck:ai/);
  const narrow = render({}, 28, phase);
  expect(narrow).toContain("devkit-wt1");
  expect(narrow).toContain("pnpm typecheck:ai");
  for (const line of narrow.split("\n")) expect(visibleWidth(line)).toBeLessThanOrEqual(28);
  expect(render({ ...done, expanded: true }, 100, landed)).toContain(command);
});

it("shows the last reported step on a Bash timeout, not on simulated log output", () => {
  const render = row("devkit land --jsonl");
  const error = { ...done, isError: true };
  const timeout = "Command timed out after 1 seconds";
  expect(render(error, 100, `${phase}\n\n${timeout}`)).toContain("timeout · check");
  expect(render(error, 100, `${landed}\n\n${timeout}`)).toMatch(/✗.*timeout/);
  expect(render(error, 100, timeout)).toContain("timeout");
  expect(
    render(
      error,
      100,
      `${phase}\n\n${timeout}. The shell exited with code 0 after 0.1 seconds, but background processes it started kept writing output until the timeout.`,
    ),
  ).toContain("timeout · check");
  const log = JSON.stringify({ v: 1, type: "log", stream: "stdout", text: timeout });
  expect(render(error, 100, `${phase}${log}\n\nCommand exited with code 1`)).not.toContain(
    "timeout",
  );
  expect(render(done, 100, `${phase}\n\n${timeout}`)).toContain("unconfirmed");
});

it("uses complete snapshot records and waits for Bash before confirming a landing", () => {
  const render = row(structured);
  expect(render({}, 100, phase.slice(0, -1))).not.toContain("check");
  expect(render({}, 100, phase + landed.slice(0, 12))).toMatch(/devkit-wt1.*check.*0s/);
  expect(render({}, 100, phase + landed)).not.toMatch(/✓|landed/);
  expect(render(done, 100, phase + landed)).toMatch(/✓.*landed/);
  expect(render({ ...done, isError: true }, 100, landed)).toContain("✗");
  for (const output of [
    phase,
    landed.trimEnd(),
    `${landed}{`,
    `bad\n${landed}`,
    landed.replace('"v":1', '"v":2'),
    landed + landed,
  ]) {
    expect(render(done, 100, output)).toMatch(/unconfirmed/i);
  }
  expect(render(done, 100, landed, { truncation: { truncated: true } })).not.toContain("✓");
});

it("ignores unfamiliar v1 progress values but not malformed attempts", () => {
  const render = row(structured);
  const future = `{"v":1,"type":"wait","resource":"other-lock"}\n${phase.replace("check", "future-phase")}`;
  expect(render(done, 100, future + landed)).toContain("✓");
  expect(render(done, 100, future.replace('"attempt":1', '"attempt":0') + landed)).toContain(
    "unconfirmed",
  );
});

it("distinguishes finalization failure after updating main from a confirmed landing", () => {
  const failure =
    '{"v":1,"type":"result","phase":"fast-forward","outcome":"failed","code":"landed","message":"Inspect both worktrees."}\n';
  expect(row(structured)({ ...done, isError: true }, 100, failure)).toMatch(
    /✗.*finalization failed/,
  );
  const expanded = row(structured)({ ...done, isError: true, expanded: true }, 100, failure);
  expect(expanded).toMatch(/✗.*main updated.*finalization failed.*fast-forward/);
  expect(expanded).toContain("Inspect both worktrees.");
});

it("tracks lock position and retries and distinguishes previews from landings", () => {
  const render = row("devkit land --jsonl");
  const wait = '{"v":1,"type":"wait","resource":"land-lock"}\n';
  const queue = `${wait}{"v":1,"type":"queue","position":2,"total":3}\n`;
  expect(render({}, 100, wait)).toContain("lock");
  expect(render({}, 100, queue)).toContain("2/3");
  expect(render({}, 100, `${queue}{"v":1,"type":"retry","attempt":2}\n`)).toMatch(/retry.*2/);
  for (const [mode, outcome] of [
    ["plan", "planned"],
    ["dry-run", "dry-run"],
  ]) {
    const result = row(`devkit land --${mode} --jsonl`)(
      done,
      100,
      `{"v":1,"type":"result","outcome":"${outcome}"}\n`,
    );
    expect(result).toContain(outcome);
    expect(result).not.toMatch(/✓|landed/);
  }
});

it("groups phases by attempt and shows a short commit only after confirmed completion", () => {
  const render = row(structured);
  const output = phase.replace("check", "validate") + phase + landed;
  const live = render({ expanded: true }, 100, output);
  expect(live).toMatch(/devkit-wt1.*check.*0s/);
  expect(live).not.toMatch(/✓|aaaaaaaa/);
  const complete = render({ ...done, expanded: true, durationMs: 12400 }, 100, output);
  expect(complete).toContain(structured);
  expect(complete).toMatch(/✓.*Landed.*aaaaaaaa/);
  expect(complete).toContain("12.4s");
  expect(complete).toMatch(/Attempt 1\n +validate.*check/);
  const narrow = render({ ...done, expanded: true }, 20, output);
  for (const line of narrow.split("\n")) expect(visibleWidth(line)).toBeLessThanOrEqual(20);
  expect(complete).not.toContain(landed.trim());
});

it("preserves raw evidence for unknown, incomplete and truncated snapshots", () => {
  const render = row(structured);
  const ctx = { ...done, expanded: true };
  for (const output of [
    phase,
    landed.trimEnd(),
    phase.replace("check", "future") + landed,
    `{"v":1,"type":"future"}\n${landed}`,
  ]) {
    expect(render(ctx, 200, output)).toContain(output.trimEnd());
  }
  const clipped = render(ctx, 200, landed, { truncation: { truncated: true } });
  expect(clipped).toContain(landed.trim());
  expect(clipped).toContain("unconfirmed");
});

it("shows a preflight failure once, with the recorded duration", () => {
  const output =
    '{"v":1,"type":"phase","phase":"preflight"}\n' +
    '{"v":1,"type":"result","outcome":"failed","phase":"preflight","code":"no-commits","message":"Nothing to land."}\n';
  const expanded = row(structured)(
    { ...done, expanded: true, isError: true, durationMs: 320 },
    100,
    output,
  );
  expect(expanded).toMatch(/Land failed.*preflight.*0\.3s/);
  expect(expanded.match(/preflight/g)).toHaveLength(1);
  expect(expanded.match(/no-commits/g)).toHaveLength(1);
});

it("retains failure guidance, warnings and shell status without duplicate JSONL", () => {
  const render = row(structured);
  const warning = '{"v":1,"type":"warning","code":"log-incomplete","message":"Incomplete log."}\n';
  const failure =
    '{"v":1,"type":"result","phase":"check","outcome":"failed","code":"check-failed","message":"Inspect the log.","log":"logs/check","report":"logs/report","mainMoved":true}\n';
  const retry = '{"v":1,"type":"retry","attempt":2}\n';
  const second = phase.replace('"attempt":1', '"attempt":2');
  const output = `${phase + retry + second + warning + failure}\n\nCommand exited with code 1`;
  expect(render(done, 100, phase + failure)).toMatch(/✗.*check-failed/);
  expect(render({ ...done, isError: true }, 100, output)).toMatch(/✗.*check-failed/);
  const expanded = render({ ...done, isError: true, expanded: true }, 300, output);
  expect(expanded).toContain(structured);
  expect(expanded).toMatch(/Land failed.*check.*Attempt 2/);
  expect(expanded).toMatch(/Attempt 1\n +check/);
  expect(expanded.match(/check-failed/g)).toHaveLength(1);
  expect(expanded).toContain("Command exited with code 1");
  for (const fact of [
    "Incomplete log.",
    "Inspect the log.",
    "logs/check",
    "logs/report",
    "main moved",
  ])
    expect(expanded).toContain(fact);
  expect(expanded).not.toContain(failure.trim());
});

it("joins untrusted log chunks per stream without executing controls or interpreting events", () => {
  const render = row("devkit land --jsonl");
  const log = (stream: string, text: string) =>
    `${JSON.stringify({ v: 1, type: "log", stream, text })}\n`;
  const output =
    phase + log("stdout", "hello\x1b[") + log("stderr", landed) + log("stdout", "2J world\r!");
  expect(render(done, 100, output)).toContain("unconfirmed");
  const expanded = render({ ...done, expanded: true }, 300, output);
  expect(expanded).toContain("hello world");
  expect(expanded).not.toContain("\x1b[2J");
  expect(expanded).not.toContain("\r");
  expect(expanded).toContain(landed.trim());
  expect(render(done, 100, `${output}{"v":1,"type":"future"}\n${landed}`)).toContain("✓");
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
