import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { measureSession } from "../review-context.mjs";

function session() {
  const entries = [];
  function add(message, parentId = entries.at(-1)?.id ?? null) {
    entries.push({ type: "message", id: String(entries.length), parentId, message });
  }
  function turn(content = [], parent) {
    add(
      {
        role: "assistant",
        content,
        usage: { input: 100, cacheRead: 30, cacheWrite: 5, output: 12 },
      },
      parent,
    );
  }
  function result(id, text, details, toolName = "review_run") {
    add({
      role: "toolResult",
      toolName,
      toolCallId: id,
      content: [{ type: "text", text }],
      details,
      isError: !details,
    });
  }
  return { entries, add, turn, result };
}
function read(id, path) {
  return { type: "toolCall", name: "read", id, arguments: { path } };
}

it("matches visible reports by path and counts each shared line once, not across siblings", () => {
  const { entries, turn, result } = session();
  turn();
  result("a", "Original finding\nOriginal finding", review);
  turn([read("b", "private.md")]);
  result("b", "Original finding\nMore evidence", {}, "read");
  turn([read("c", "private.md")], "0");
  result("c", "Original finding\nMore evidence", {}, "read");
  expect(measureSession(entries).totals).toMatchObject({ overlap: 16, spills: 1, repeated: 0 });
});

it("counts visible identical reads but not an aborted zero-usage turn or separate child usage", () => {
  const { entries, turn, result, add } = session();
  for (const id of ["a", "b"]) {
    turn([read(id, "code-review/SKILL.md")]);
    result(id, "instructions", {}, "read");
  }
  entries.push({ type: "usage", usage: { input: 1200 } });
  add({
    role: "assistant",
    content: null,
    stopReason: "aborted",
    usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  });
  expect(measureSession(entries).phases[0]).toMatchObject({
    repeatSkill: 12,
    end: 135,
    input: 200,
    turns: 2,
    failedTurns: 1,
  });
});

it("does not count a removed instruction as visible on the next read", () => {
  const { entries, turn, result } = session();
  turn([read("a", "code-review/SKILL.md")]);
  result("a", "instructions", {}, "read");
  entries.push({ type: "context_edit", id: "2", parentId: "1", targetId: "1", replacement: null });
  turn([read("b", "code-review/SKILL.md")]);
  result("b", "instructions", {}, "read");
  expect(measureSession(entries).totals).toMatchObject({ skill: 24, repeatSkill: 0 });
});

it("separates nested read attempts from returned bytes and ignores unrelated output paths", () => {
  const { entries, turn, result } = session();
  turn();
  result("a", "Original finding", review);
  result("b", "other", { output: { fullOutputPath: "other.md" } }, "bash");
  turn();
  const calls = ["private.md", "other.md"].map((path) => ({
    name: "read",
    args: JSON.stringify({ path }),
  }));
  result("c", "filtered", { calls }, "codemode");
  expect(measureSession(entries).totals).toMatchObject({
    nestedReads: 2,
    reportCalls: 1,
    report: 0,
    overlap: 0,
  });
});

const review = {
  kind: "review-batch",
  review: { tasks: [{ id: "spec" }] },
  results: [{ taskId: "spec", status: "completed" }],
  output: { fullOutputPath: "private.md" },
};

it("separates partial review text and recollection bytes from unique background completions", () => {
  const { entries, result } = session();
  for (const [id, complete] of [
    ["a", false],
    ["b", true],
    ["c", true],
  ])
    result(id, "text", { ...review, batchId: "batch", complete }, "agent_result");
  expect(measureSession(entries).totals).toMatchObject({
    completed: 1,
    partialBytes: 4,
    inline: 8,
    recollected: 4,
    handoff: 0,
  });
});

function run(...args) {
  return spawnSync(process.execPath, ["scripts/review-context.mjs", ...args], { encoding: "utf8" });
}

it("excludes copied, incomplete and cutoff histories and prints only aggregate data", () => {
  const dir = mkdtempSync(join(tmpdir(), "review-context-"));
  try {
    const cutoff = "2026-01-02T00:00:00Z";
    for (const name of ["valid", "copy", "late", "partial"]) {
      const { entries, result } = session();
      for (const n of [1, 2])
        result(
          `${name === "copy" ? "valid" : name}-${n}`,
          "private text",
          n === 2 && name === "partial" ? { ...review, results: [] } : review,
        );
      writeFileSync(
        join(dir, `${name}.jsonl`),
        entries
          .map((e, i) =>
            JSON.stringify({
              ...e,
              timestamp: i && name === "late" ? cutoff : "2026-01-01T00:00:00Z",
            }),
          )
          .join("\n"),
      );
    }
    const r = run(dir, cutoff);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toContain("private");
    expect(JSON.parse(r.stdout)).toMatchObject({
      duplicates: 1,
      partial: 1,
      all: { sessions: 1, totals: { completed: 2 } },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  [[], "Expected session"],
  [["sessions", "invalid"], "Expected exclusive ISO"],
])("rejects invalid arguments %j", (args, reason) => {
  const r = run(...args);
  expect(r.status).not.toBe(0);
  expect(r.stderr).toContain(reason);
});

it("counts a delivered review once but keeps rejected attempts and parent usage in their phases", () => {
  const { entries, add, turn, result } = session();
  add({ role: "user" });
  turn();
  result("a", "summary", review);
  result("a", "summary", review);
  add({ role: "user" });
  turn();
  result("b", "invalid", undefined);
  const report = measureSession(entries);
  expect(report.phases).toMatchObject([
    { completed: 1, start: 135 },
    { completed: 0, rejected: 1 },
  ]);
  expect(report.totals).toMatchObject({
    turns: 2,
    input: 200,
    output: 24,
    cacheRead: 60,
    cacheWrite: 10,
  });
});
