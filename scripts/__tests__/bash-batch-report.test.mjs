import { expect, it } from "vitest";
import { compare, measure } from "../bash-batch-report.mjs";

function script(id, code) {
  return {
    timestamp: "2026-12-01T10:00:00Z",
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id, name: "codemode", arguments: { code } }],
    },
  };
}

it("resolves literal saved wrappers only within their session and excludes mixed and sequential scripts", () => {
  const invoke = 'eval(load("commands"))(["a", "b"])';
  const pair = 'tools.bash({command:"a"}), tools.bash({command:"b"})';
  const report = measure([
    [
      script(
        "store",
        'store("commands", "xs => Promise.allSettled(xs.map(command => tools.bash({command})))")',
      ),
      script("saved", invoke),
      script("overwrite", 'store("commands", "not a wrapper")'),
      script("stale", invoke),
      script("mixed", `Promise.allSettled([${pair}, tools.read({})])`),
      script("serial", pair),
      script("parallel", `Promise.allSettled([${pair}])`),
    ],
    [script("unknown", invoke)],
  ]);
  expect(report).toMatchObject({
    multiBash: 4,
    pure: 2,
    saved: 1,
    eligible: 2,
    wrapperShare: 0.5,
    adoption: 0,
  });
});

it("counts a nested batch and its outer text once, including paths, and retains zero-use sessions", () => {
  const result = "full_output_path: /tmp/example";
  const nested = script("batch", 'tools.bash_batch({commands:["a", "b"]})');
  const report = measure([
    [
      nested,
      { message: { role: "toolResult", toolCallId: "batch", content: [{ text: result }] } },
      script("read", 'tools.read({path:"/tmp/example"})'),
    ],
    [
      nested,
      script("manual", 'Promise.allSettled(["a","b"].map(command => tools.bash({command})))'),
    ],
  ]);
  expect(report).toMatchObject({
    eligible: 2,
    adoption: 0.5,
    helperCalls: 1,
    helperCommands: 2,
    paths: 1,
    followupReads: 1,
    resultChars: { count: 1, median: result.length },
  });
});

it("requires both sample floors and accepts the exact relative thresholds", () => {
  const before = { wrapperShare: 0.8, resultChars: { median: 100, p90: 200 } };
  const after = {
    activeDays: 14,
    eligible: 300,
    adoption: 0.5,
    wrapperShare: 0.2,
    resultChars: { median: 110, p90: 150 },
  };
  expect(compare(before, after).met).toBe(true);
  expect(compare(before, { ...after, activeDays: 13 }).ready).toBe(false);
  expect(compare(before, { ...after, eligible: 299 }).ready).toBe(false);
});
