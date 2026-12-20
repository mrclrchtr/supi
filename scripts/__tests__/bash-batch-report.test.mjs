import { expect, it } from "vitest";
import { compare, measure, measureActive } from "../bash-batch-report.mjs";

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

it("requires stable registration and prompt evidence, independent of helper use", () => {
  const status = {
    type: "custom",
    customType: "supi-status",
    data: {
      type: "supi_status",
      version: 2,
      phase: "resources_discover",
      tools: { registered: ["bash_batch", "bash", "codemode"] },
    },
  };
  const system = (patch) => ({ type: "message", message: { role: "system", ...patch } });
  const start = system({
    toolsAdded: [{ name: "bash" }, { name: "codemode" }],
    sections: {
      codemode:
        "<codemode>\n- batch: Run independent Bash commands in parallel with compact results.\n</codemode>",
    },
  });
  const manual = script(
    "manual",
    'Promise.allSettled(["a","b"].map(command => tools.bash({command})))',
  );
  const helper = script("helper", 'tools.bash_batch({commands:["a","b"]})');
  function session(...entries) {
    return [
      { type: "session" },
      ...entries.map((entry, i) => ({
        type: "message",
        id: String(i),
        parentId: i ? String(i - 1) : null,
        ...entry,
      })),
    ];
  }
  const unknown = [
    session(start, helper),
    session(status, helper, start),
    session(status, start, helper, system({ sections: { codemode: null } })),
    session(status, start, system({ toolsRemoved: [{ name: "bash" }] }), helper),
    session(status, start, status, helper),
    session(status, start, { ...helper, parentId: "0" }),
  ];
  expect(measureActive(unknown).after).toBeUndefined();
  expect(
    measureActive([
      ...unknown,
      null,
      session(status, start, system({ sections: { cwd: "changed" } }), manual),
      session(status, start, { message: { role: "assistant", content: [] } }),
    ]),
  ).toMatchObject({
    coverage: { confirmed: 2, excluded: 7, unparsable: 1 },
    after: { eligible: 1, helperCalls: 0, adoption: 0 },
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
