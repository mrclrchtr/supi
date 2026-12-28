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
