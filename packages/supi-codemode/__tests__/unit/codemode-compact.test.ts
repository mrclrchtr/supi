import type { ToolRenderers } from "@earendil-works/pi-coding-agent";
import { RUNNING_PREVIEW } from "@mrclrchtr/supi-core/running-preview";
import { createMarkedTheme, createPiMock } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it, vi } from "vitest";
import { callDetail } from "../../src/codemode-call-detail.ts";
import { createCodemodeCompactRenderers, hiddenSummary } from "../../src/codemode-compact.ts";
import extension from "../../src/extension.ts";
import { BatchHistory } from "../../src/tool/bash_batch/status.ts";

type RenderResult = NonNullable<ToolRenderers["renderResult"]>;
type RenderContext = Parameters<RenderResult>[3];

const theme = createMarkedTheme() as never;
const nativeComponent = { render: () => ["native"], invalidate() {} };

function setup(history = new BatchHistory()) {
  const native = {
    renderCall: vi.fn(() => nativeComponent),
    renderResult: vi.fn(() => nativeComponent),
  };
  return { native, renderers: createCodemodeCompactRenderers(native, history) };
}

function context(overrides: Partial<RenderContext> = {}): RenderContext {
  return {
    args: {},
    toolCallId: "t1",
    invalidate: () => {},
    lastComponent: undefined,
    state: {},
    cwd: "/repo",
    executionStarted: true,
    argsComplete: true,
    isPartial: false,
    expanded: false,
    showImages: false,
    isError: false,
    durationMs: 2400,
    outputPad: 1,
    keyText: () => "ctrl+o",
    keyHint: (_key, description) => description,
    ...overrides,
  };
}

function pairedContext(renderers: ToolRenderers, isError = false) {
  const ctx = context({ isError });
  renderers.renderCall?.({ code: "return 1" }, theme, ctx);
  return ctx;
}

const calls = [
  { name: "read", args: '{"path":"a.ts"}', status: "ok", durationMs: 12 },
  {
    name: "bash",
    args: '{"command":"ls"}',
    status: "error",
    durationMs: 1500,
    error: "ENOENT: access '/repo/x.ts'",
  },
  { name: "grep", args: '{"pattern":"x"}', status: "ok" },
  { name: "read", args: '{"path":"b.ts","offset":3}', status: "ok", cost: 0.004 },
];

const result = {
  content: [
    { type: "text", text: "Script completed\nWall time 2.4 seconds\nOutput:\n" },
    { type: "text", text: "first line\nsecond line\n" },
  ],
  details: { calls },
};

describe("codemode compact renderer", () => {
  it("hides source and keeps the outcome ahead of the description at narrow widths", () => {
    const { renderers } = setup();
    const ctx = context();
    const plain = {
      fg: (_: string, value: string) => value,
      bold: (value: string) => value,
    } as never;
    const call = (code: string) => renderers.renderCall?.({ code }, plain, ctx);
    expect(call("// @options: {}\nconst x = 1;")?.render(80)).toEqual(["codemode"]);
    const header = call("// A long description that must yield to the status");
    renderers.renderResult?.(result as never, { expanded: false, isPartial: false }, plain, ctx);
    const line = header?.render(56)[0];
    for (const fact of ["codemode", "…", "⚠", "2.4s", "4 calls", "1 failed", "$0.004"])
      expect(line).toContain(fact);
    expect(line).toMatch(/A long.*….*⚠/);
    for (const width of [16, 10]) {
      const narrow = header?.render(width)[0];
      expect(narrow).toContain("codemode");
      expect(narrow).toContain("⚠");
      expect(narrow).not.toContain("4 calls");
    }
    expect(header?.render(16)[0]).toContain("2.4s");
    expect(header?.render(10)[0]).not.toContain("2.4s");
  });

  it("retains status when HTML export draws the call before the result", () => {
    const { renderers } = setup();
    const ctx = context();
    renderers.renderCall?.({ code: "return 1" }, theme, ctx).render(100);
    const lines = renderers
      .renderResult?.(result as never, { expanded: false, isPartial: false }, theme, ctx)
      .render(200);
    expect(lines?.join("\n")).toContain("4 calls · 1 failed");
  });

  it("applies the requested running time before the first result without inventing calls", () => {
    const { renderers } = setup();
    const preview = { elapsedMs: 2400, applied: false };
    const ctx = context({ isPartial: true, state: { [RUNNING_PREVIEW]: preview } });
    const line = renderers.renderCall?.({ code: "// Check changes" }, theme, ctx).render(160)[0];
    expect(line).toContain("Running");
    expect(line).toContain("2.4s");
    expect(line).not.toContain("calls");
    expect(preview.applied).toBe(true);
  });

  it("updates the header from running to success or failure", () => {
    const { renderers } = setup();
    const ctx = context();
    const header = renderers.renderCall?.({ code: "return 1" }, theme, ctx);
    for (const [isPartial, isError, expected] of [
      [true, false, "… Running"],
      [false, false, "✓"],
      [false, true, "✗ Failed"],
    ] as const) {
      renderers.renderResult?.(
        { content: [], details: undefined },
        { expanded: false, isPartial },
        theme,
        {
          ...ctx,
          isError,
        },
      );
      expect(header?.render(200)[0]).toContain(expected);
    }
  });

  it("shows a leading comment as the script's purpose without comment markers", () => {
    const { renderers } = setup();
    const render = (code: string) => renderers.renderCall?.({ code }, theme, context()).render(200);
    expect(render("// Check diagnostics\nreturn 1;")).toEqual([
      "[toolTitle][bold]codemode[/bold][/toolTitle]  [text]Check diagnostics[/text]",
    ]);
    expect(render("/** Outline files */\nreturn 1;")?.[0]).toContain("[text]Outline files[/text]");
    expect(render("//\nreturn 1;")?.[0]).not.toContain("//");
  });

  it("lists every call, the status, and the first output line", () => {
    const { renderers } = setup();
    const lines = renderers
      .renderResult?.(
        result as never,
        { expanded: false, isPartial: false },
        theme,
        pairedContext(renderers),
      )
      .render(200);
    expect(lines).toEqual([
      "  [success]✓[/success] [toolTitle]read[/toolTitle] [muted]a.ts[/muted]",
      "  [error]✗[/error] [toolTitle]bash[/toolTitle] [muted]ls[/muted][dim] 1.5s[/dim] [error]ENOENT: access 'x.ts'[/error]",
      "  [success]✓[/success] [toolTitle]grep[/toolTitle] [muted]x[/muted]",
      "  [success]✓[/success] [toolTitle]read[/toolTitle] [muted]b.ts[/muted]",
      "  [toolOutput]first line[/toolOutput][dim] (+1 line, ctrl+o)[/dim]",
    ]);
  });

  it("merges repeated calls and caps long call lists, keeping failures", () => {
    const { renderers } = setup();
    const sleep = { name: "bash", args: '{"command":"sleep 1"}', status: "ok", durationMs: 1000 };
    const many = [
      { name: "read", args: '{"path":"fail.ts"}', status: "error", error: "missing" },
      ...Array.from({ length: 12 }, (_, i) => [
        { name: "read", args: `{"path":"f${i}.ts"}`, status: "ok" },
        sleep,
        sleep,
      ]).flat(),
    ];
    const lines = renderers
      .renderResult?.(
        { content: [], details: { calls: many } } as never,
        { expanded: false, isPartial: false },
        theme,
        pairedContext(renderers),
      )
      .render(200);
    expect(lines).toEqual([
      "  [error]✗[/error] [toolTitle]read[/toolTitle] [muted]fail.ts[/muted] [error]missing[/error]",
      "  [dim]… 27 more calls: bash ×18, read ×9 (ctrl+o)[/dim]",
      "  [success]✓[/success] [toolTitle]read[/toolTitle] [muted]f9.ts[/muted]",
      "  [success]✓[/success] [toolTitle]bash[/toolTitle] [muted]sleep 1[/muted][dim] ×2[/dim][dim] 2.0s[/dim]",
      "  [success]✓[/success] [toolTitle]read[/toolTitle] [muted]f10.ts[/muted]",
      "  [success]✓[/success] [toolTitle]bash[/toolTitle] [muted]sleep 1[/muted][dim] ×2[/dim][dim] 2.0s[/dim]",
      "  [success]✓[/success] [toolTitle]read[/toolTitle] [muted]f11.ts[/muted]",
      "  [success]✓[/success] [toolTitle]bash[/toolTitle] [muted]sleep 1[/muted][dim] ×2[/dim][dim] 2.0s[/dim]",
    ]);
  });

  function renderCalls(
    nested: { name: string; args: string; status: string }[],
    history?: BatchHistory,
  ) {
    const { renderers } = setup(history);
    return (
      renderers
        .renderResult?.(
          { content: [], details: { calls: nested } } as never,
          { expanded: false, isPartial: false },
          theme,
          pairedContext(renderers),
        )
        .render(200) ?? []
    );
  }

  it("shortens only workspace paths and aligns visible tool names", () => {
    const lines = renderCalls([
      { name: "read", args: '{"path":"/repo/src/x.ts"}', status: "ok" },
      { name: "bash", args: '{"command":"/repo/src/x.ts"}', status: "ok" },
      { name: "code_health", args: '{"scope":"/repo-other"}', status: "ok" },
    ]);
    expect(lines[0]).toContain("[muted]src/x.ts");
    const columns = lines.map((line) =>
      line.replaceAll(/\[\/?\w+\]/g, "").search(/(?:src\/|\/repo)/),
    );
    expect(new Set(columns).size).toBe(1);
    expect(lines[1]).toContain("/repo/src/x.ts");
    expect(lines[2]).toContain("/repo-other");
  });

  it("lists labels and commands without merging different batches of equal size", () => {
    const batches = [
      ["pwd", { command: "git status", label: "Changes" }],
      [{ command: "ls" }, "date"],
    ];
    const lines = renderCalls(
      batches.map((commands) => ({
        name: "bash_batch",
        status: "ok",
        args: JSON.stringify({ commands }),
      })),
    );
    expect(lines.filter((line) => line.includes("2 commands"))).toHaveLength(2);
    expect(lines.join("\n")).toMatch(/pwd.*Changes.*ls.*date/s);
    expect(lines.join("\n")).not.toContain("git status");
  });

  it("keeps late failures visible and separates identical batches with different outcomes", () => {
    const commands = Array.from({ length: 10 }, (_, i) => `check ${i}`);
    const args = JSON.stringify({ commands });
    const history = new BatchHistory();
    const nested = ["ok", "again", "failed", "other"].map((id) => {
      history.remember(id, commands, {
        results: commands.map((_, index) => ({
          index,
          status: "executed",
          exit_code: index === 9 ? (id === "failed" ? 7 : id === "other" ? 8 : 0) : 0,
        })),
      });
      return { id, name: "bash_batch", status: "ok", args };
    });
    const lines = renderCalls(nested, history);
    expect(lines).toHaveLength(8);
    expect(lines.filter((line) => line.includes("[warning]⚠"))).toHaveLength(2);
    expect(lines.join("\n")).toMatch(/check 9.*exit 7/);
    expect(lines.join("\n")).toMatch(/check 9.*exit 8/);
    expect(lines[0]).toContain("×2");
    expect(renderCalls(nested).join("\n")).not.toContain("exit 7");
  });

  it("distinguishes commands and labels beyond identical clipped previews", () => {
    const history = new BatchHistory();
    const nested = ["first", "repeat", "different", "renamed"].map((id) => {
      const commands = [
        `echo ${"x".repeat(220)}`,
        {
          command: id === "first" || id === "repeat" ? "git status" : "git diff",
          label: id === "renamed" ? "Diff" : "Check",
        },
      ];
      history.remember(id, commands, {
        results: commands.map((_, index) => ({ index, status: "executed", exit_code: 0 })),
      });
      return {
        id,
        name: "bash_batch",
        status: "ok",
        args: JSON.stringify({ commands }).slice(0, 200),
      };
    });
    const lines = renderCalls(nested, history);
    expect(lines[0]).toContain("×2");
    expect(lines.filter((line) => line.includes("bash_batch"))).toHaveLength(3);
  });

  it("keeps the failure count and exit code visible in 18 inner columns", () => {
    const history = new BatchHistory();
    history.remember("narrow", ["first", "second"], {
      results: [
        { index: 0, status: "executed", exit_code: 7 },
        { index: 1, status: "executed", exit_code: 0 },
      ],
    });
    const { renderers } = setup(history);
    const plain = {
      fg: (_: string, value: string) => value,
      bold: (value: string) => value,
    } as never;
    const calls = [
      { id: "narrow", name: "bash_batch", status: "ok", args: '{"commands":["first","second"]}' },
    ];
    const rows = renderers
      .renderResult?.(
        { content: [], details: { calls } },
        { expanded: false, isPartial: false },
        plain,
        pairedContext(renderers),
      )
      .render(18);
    expect(rows?.[0]).toContain("1 failed");
    expect(rows?.[1]).toContain("exit 7");
  });

  it("warns in the header and shows labels and commands beyond the preview", () => {
    const history = new BatchHistory();
    const commands = [
      { command: `echo ${"x".repeat(220)}`, label: "Long check" },
      ...Array.from({ length: 8 }, (_, i) => `check ${i}\nexit 3`),
    ];
    history.remember("clipped", commands, {
      results: Array.from({ length: 9 }, (_, index) => ({
        index,
        status: "executed",
        exit_code: 3,
      })),
    });
    const { renderers } = setup(history);
    const ctx = context();
    const header = renderers.renderCall?.({ code: "" }, theme, ctx);
    const calls = [
      {
        name: "bash_batch",
        status: "ok",
        id: "clipped",
        args: JSON.stringify({ commands }).slice(0, 200),
      },
    ];
    const rows = renderers
      .renderResult?.(
        { content: [], details: { calls } },
        { expanded: false, isPartial: false },
        theme,
        ctx,
      )
      .render(200);
    expect(header?.render(200)[0]).toContain("[warning]⚠");
    expect(rows?.join("\n")).toMatch(/Long check.*exit 3/);
    expect(rows?.join("\n")).toMatch(/check 0 ↵ exit 3.*exit 3/);
    expect(rows?.at(-1)).toContain("2 more");
  });

  it("shows line breaks consistently for string and object commands", () => {
    const commands = ["echo first\necho second", { command: "echo first\r\necho second" }];
    const lines = renderCalls([
      { name: "bash_batch", status: "ok", args: JSON.stringify({ commands }) },
    ]);
    expect(lines.filter((line) => line.includes("echo first ↵ echo second"))).toHaveLength(2);
  });

  it("reserves call rows for failures and falls back when batch arguments are clipped", () => {
    const commands = Array.from({ length: 10 }, (_, i) => `echo ${i}`);
    const lines = renderCalls([
      { name: "bash_batch", status: "ok", args: JSON.stringify({ commands }) },
      { name: "bash_batch", status: "ok", args: '{"commands":["incomplete' },
      { name: "bash", status: "error", args: '{"command":"failed-check"}' },
    ]);
    expect(lines).toHaveLength(8);
    const output = lines.join("\n");
    expect(output).toContain("echo 0");
    expect(output).toContain("6 more");
    expect(output).toContain("commands unavailable");
    expect(output).not.toContain("incomplete");
    expect(output).toContain("failed-check");
  });

  it("shows the script error on failure", () => {
    const { renderers } = setup();
    const failed = {
      content: [
        { type: "text", text: "Script failed\nWall time 0.1 seconds\nOutput:\n" },
        { type: "text", text: "Script error:\nReferenceError: y is not defined" },
      ],
      details: { calls: [] },
    };
    const lines = renderers
      .renderResult?.(
        failed as never,
        { expanded: false, isPartial: false },
        theme,
        pairedContext(renderers, true),
      )
      .render(200);
    expect(lines).toEqual(["  [error]ReferenceError: y is not defined[/error]"]);
  });

  it("delegates expanded rows to Pi's renderer with its own component slot", () => {
    const { native, renderers } = setup();
    const ctx = context({ expanded: true, lastComponent: { render: () => [], invalidate() {} } });
    renderers.renderCall?.({ code: "x" }, theme, ctx);
    const first = native.renderCall.mock.calls[0] as unknown as [unknown, unknown, RenderContext];
    expect(first[2].lastComponent).toBeUndefined();
    renderers.renderCall?.({ code: "x" }, theme, ctx);
    const second = native.renderCall.mock.calls[1] as unknown as [unknown, unknown, RenderContext];
    expect(second[2].lastComponent).toBe(nativeComponent);
  });
});

describe("hiddenSummary", () => {
  const group = (name: string, count: number) => ({
    name,
    detail: "",
    status: "ok" as const,
    count,
  });

  it("lists at most three tools, most frequent first", () => {
    const hidden = [
      group("read", 1),
      group("bash", 3),
      group("grep", 1),
      group("read", 1),
      group("web_search", 1),
    ];
    expect(hiddenSummary(hidden)).toBe("… 7 more calls: bash ×3, read ×2, grep, …");
  });

  it("uses the singular for one hidden call", () => {
    expect(hiddenSummary([group("read", 1)])).toBe("… 1 more call: read");
  });
});

describe("callDetail", () => {
  it("finds a path inside a nested target object", () => {
    expect(callDetail('{"target":{"file":"src/a.ts"}}')).toBe("src/a.ts");
  });

  it("uses tool-specific details for code-intelligence tools", () => {
    const find = '{"search":{"ast":{"kind":"definition","query":"callDetail"}},"scopes":["src"]}';
    expect(callDetail(find, "code_find")).toBe("callDetail");
    expect(callDetail('{"anchor":{"file":"a.ts","line":4,"character":2}}', "code_inspect")).toBe(
      "a.ts:4",
    );
    expect(callDetail('{"scope":"src","refresh":true}', "code_health")).toBe("src");
    expect(callDetail('{"include":["servers"]}', "code_health")).toBe("workspace");
  });

  it.each(["read", "write", "edit"])(
    "recovers a complete leading path from clipped %s arguments",
    (tool) => {
      expect(callDetail('{"path":"/repo/a\\"b.ts","content":"private...', tool, "/repo")).toBe(
        'a"b.ts',
      );
      expect(callDetail('{"content":"private...', tool)).not.toContain("private");
      expect(callDetail('{"path":"/repo/long-pa...', tool, "/repo")).toBe("long-pa…");
    },
  );

  it("falls back to raw args when the JSON was truncated", () => {
    expect(callDetail('{"path":"a.ts","con...')).toBe('{"path":"a.ts","con...');
  });
});

describe("codemodeCompact registration", () => {
  function resolve(parameters: unknown) {
    let resolver: ((name: string, next: () => ToolRenderers) => unknown) | undefined;
    const pi = createPiMock();
    Object.assign(pi, {
      registerToolRenderer: (r: typeof resolver) => {
        resolver = r;
      },
    });
    pi.registerTool({ name: "codemode", parameters });
    extension(pi);
    const native = { renderCall: () => nativeComponent, renderResult: () => nativeComponent };
    return { native, resolved: resolver?.("codemode", () => native) };
  }

  it("wraps a re-registered codemode that keeps the code input", () => {
    const { native, resolved } = resolve({ properties: { code: { type: "string" } } });
    expect(resolved).not.toBe(native);
  });

  it("keeps the renderer of an unrelated codemode tool", () => {
    const { native, resolved } = resolve({ properties: { script: { type: "string" } } });
    expect(resolved).toBe(native);
  });
});
