import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { assert, expect, it } from "vitest";
import registerPiPatches from "../../src/extension.ts";
import { MAX_LINE_CHARS } from "../../src/long-lines.ts";

it.each([
  { size: 6000, array: false, prefix: [] },
  { size: 80000, array: true, prefix: [] },
  {
    size: 6001,
    array: false,
    prefix: ["Warning: truncated output", "[Could not save the full output: disk full]"],
  },
])(
  "bounds a $size-character line only in the final Codemode preview",
  async ({ size, array, prefix }) => {
    const offline = await createOfflineSession({ extensionFactories: [registerPiPatches] });
    try {
      const lines = [...prefix, "x".repeat(size), "cache hit"];
      await writeFile(join(offline.cwd, "log"), lines.join("\n"));
      const result = await offline.runScript(`
      const { output } = await tools.bash({ command: "cat log" });
      return ${array ? 'output.split("\\n")' : "output"};
    `);
      expect(result.isError).toBe(false);
      const preview = result.content.map((x) => (x.type === "text" ? x.text : "")).join("");
      expect(Math.max(...preview.split("\n").map((line) => line.length))).toBeLessThanOrEqual(
        MAX_LINE_CHARS,
      );
      expect(preview).toContain("cache hit");
      expect(preview).toContain("characters");
      const path = (result.details as { fullOutputPath?: string }).fullOutputPath;
      assert(path);
      expect(preview).toContain(path);
      expect(await readFile(path, "utf8")).toBe(array ? JSON.stringify(lines) : lines.join("\n"));
    } finally {
      await offline.dispose();
    }
  },
);

it("continues at the first unread line without exposing a read footer or looping on a wide line", async () => {
  const offline = await createOfflineSession({ extensionFactories: [registerPiPatches] });
  try {
    await writeFile(join(offline.cwd, "lines"), `${"a\n".repeat(2000)}end`);
    await writeFile(join(offline.cwd, "bytes"), "é".repeat(25000) + "\nsecond".repeat(500));
    await writeFile(join(offline.cwd, "wide"), `start\n${"z".repeat(60000)}`);
    const result = await offline.runScript(`
 const first=await tools.read_page({path:"lines"});
 const last=await tools.read_page({path:"lines",offset:first.nextOffset});
 const bytes=await tools.read_page({path:"bytes"});
 let wide=await tools.read_page({path:"wide"});
 if(wide.hasMore) wide=await tools.read_page({path:"wide",offset:wide.nextOffset});
 const limited=await tools.read_page({path:"lines",limit:1});
 return [typeof await tools.read({path:"lines"}), first.reason,first.text.length,last.text,last.hasMore,bytes.reason,bytes.nextOffset,wide.reason, wide.hasMore, wide.nextOffset??null,limited.text,limited.nextOffset];
 `);
    expect(result.content.map((x) => (x.type === "text" ? x.text : "")).join("")).toContain(
      JSON.stringify([
        "string",
        "lines",
        3999,
        "end",
        false,
        "bytes",
        173,
        "oversized",
        false,
        null,
        "a",
        2,
      ]),
    );
  } finally {
    await offline.dispose();
  }
});

it("blocks a missing static tool before a write, but leaves guarded, dynamic and shadowed calls alone", async () => {
  const offline = await createOfflineSession({ extensionFactories: [registerPiPatches] });
  try {
    const blocked = await offline.runScript(
      'await tools.write({path:"marker",content:"once"}); await tools.no_such_tool({})',
    );
    expect(blocked.isError).toBe(true);
    await expect(readFile(join(offline.cwd, "marker"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(JSON.stringify(blocked.content)).toContain("api(");
    const parent = await offline.runScript(
      'await tools.read({path:"missing"}); await tools.codemode({code:""})',
    );
    expect(JSON.stringify(parent.content)).toContain("outside Codemode");
    const pending = await offline.runScript("await tools.mcp__pending__search({})");
    expect(pending.isError).toBe(true);
    expect(JSON.stringify(pending.content)).toContain("Script error:");
    const allowed = await offline.runScript(
      'if ("missing" in tools) await tools.missing({}); const key="read"; return typeof tools[key]',
    );
    expect(allowed.isError).toBe(false);
    const shadow = await offline.runScript(
      "const tools={missing(){return 1}};return tools.missing()",
    );
    expect(shadow.isError).toBe(false);
  } finally {
    await offline.dispose();
  }
});

it("checks eager calls in Promise batches and text before execution, not guarded or dynamic calls", async () => {
  const offline = await createOfflineSession({ extensionFactories: [registerPiPatches] });
  try {
    for (const expression of [
      'const results = await Promise.allSettled([tools.read({path:"marker"}), tools.no_such_tool({})])',
      'return Promise.all([tools["no_such_tool"]({})])',
      "const [result] = await Promise.all([tools.no_such_tool({})])",
      "text(await tools.no_such_tool({}))",
      "text(await Promise.all([tools.no_such_tool({})]))",
      "text(await Promise.allSettled([tools.no_such_tool({})]))",
    ]) {
      const result = await offline.runScript(
        `await tools.write({path:"marker",content:"once"}); ${expression}`,
      );
      await expect(readFile(join(offline.cwd, "marker"))).rejects.toMatchObject({ code: "ENOENT" });
      expect(JSON.stringify(result.content)).toContain("no_such_tool");
    }
    const guarded = await offline.runScript(`
      const key = "read";
      return Promise.allSettled(["missing" in tools && tools.missing({}), tools[key]({path:"absent"})]);
    `);
    expect(guarded.isError).toBe(false);
  } finally {
    await offline.dispose();
  }
});

it("recovers the failed source from this branch without replaying the completed write", async () => {
  const offline = await createOfflineSession({ extensionFactories: [registerPiPatches] });
  try {
    const code =
      'store("progress",1); await tools.write({path:"marker",content:"once"});\nthrow new Error("stop")';
    const failed = await offline.runScript(code);
    expect(failed.isError).toBe(true);
    const report = JSON.stringify(failed.content);
    expect(report).toContain("codemode.js:2");
    expect(report).toContain("write (ok)");
    expect(report).toContain("failed_script");
    expect(report).toContain("Store changes were discarded");
    expect(report).toContain("Completed tool calls were not rolled back");
    expect(await readFile(join(offline.cwd, "marker"), "utf8")).toBe("once");
    await writeFile(join(offline.cwd, "marker"), "changed");
    const resumed = await offline.runScript(
      `const failed=await tools.failed_script({toolCallId:${JSON.stringify(failed.toolCallId)}}); return load("progress")===undefined && failed.code===${JSON.stringify(code)} && await tools.read({path:"marker"})==="changed" ? "recovered" : "bad"`,
    );
    expect(JSON.stringify(resumed.content)).toContain("recovered");
  } finally {
    await offline.dispose();
  }
});

it("flags empty rejection reasons without leaking filtered arguments or failing a mixed batch", async () => {
  const offline = await createOfflineSession({ extensionFactories: [registerPiPatches] });
  try {
    await writeFile(join(offline.cwd, "ok"), "kept");
    const result = await offline.runScript(
      'const batch=await Promise.allSettled([tools.read({path:"ok"}),tools.read({path:"PRIVATE_MISSING"})]); text(batch)',
    );
    const output = result.content.map((x) => (x.type === "text" ? x.text : "")).join("");
    expect(result.isError).toBe(false);
    expect(output).toContain("kept");
    expect(output).toContain("#2 read (ENOENT)");
    expect(output).toContain("reason.message");
    expect(output).not.toContain("PRIVATE_MISSING");
  } finally {
    await offline.dispose();
  }
});
