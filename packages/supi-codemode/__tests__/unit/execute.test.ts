import { expect, it } from "vitest";
import { runBatch } from "../../src/tool/bash_batch/execute.ts";
import { BatchHistory } from "../../src/tool/bash_batch/status.ts";

it("retains recent commands and outcomes without output", () => {
  const history = new BatchHistory();
  for (let i = 0; i <= 256; i++) {
    history.remember(`batch-${i}`, [{ command: "check", label: "verify" }, "slow"], {
      results: [
        { index: 0, label: "verify", status: "executed", exit_code: 3, output: "private" },
        { index: 1, status: "failed", reason: "timeout" },
      ],
    });
  }
  expect(history.get("batch-0")).toBeUndefined();
  expect(history.get("batch-1")).toEqual({
    commands: [{ command: "check", label: "verify" }, "slow"],
    outcomes: [3, "timeout"],
  });
});

it.each([
  { commands: Array<string>(9).fill("true"), reason: "8 commands" },
  { commands: ["true", "🚀".repeat(8193)], reason: "command length" },
  { commands: ["true", { command: "true", label: "x".repeat(257) }], reason: "label length" },
])(
  "rejects excessive $reason before starting any full batch command",
  async ({ commands, reason }) => {
    const started: string[] = [];
    await expect(
      runBatch(
        commands,
        undefined,
        async ({ command }) => {
          started.push(command);
          return { message: "" };
        },
        "full",
      ),
    ).rejects.toThrow(reason);
    expect(started).toEqual([]);
  },
);

it("keeps the default compact previews for more than eight commands", async () => {
  const batch = await runBatch(Array(9).fill("check"), undefined, async () => ({
    data: { exit_code: 0, output: "x".repeat(501), full_output_path: "/saved" },
    message: "",
  }));
  expect(batch.results).toHaveLength(9);
  expect(batch.results[8]).toMatchObject({
    status: "executed",
    output: "x".repeat(500),
    clipped: true,
  });
});

it("does not transfer a silent command's share of full output to its sibling", async () => {
  const batch = await runBatch(
    ["silent", "long"],
    undefined,
    async ({ command }) => ({
      data: {
        exit_code: 0,
        output: command === "silent" ? "" : "x".repeat(65537),
        full_output_path: "/saved",
      },
      message: "",
    }),
    "full",
  );
  expect(batch.results[1]).toMatchObject({ output: "x".repeat(65536), clipped: true });
});

it("keeps completed results and never starts another command after cancellation", async () => {
  const controller = new AbortController();
  const started: string[] = [];
  const result = await runBatch(
    ["done", "running", "later"],
    controller.signal,
    async ({ command }) => {
      started.push(command);
      if (command === "done") return { data: { exit_code: 0 }, message: "" };
      controller.abort();
      return { message: "Command aborted" };
    },
  );
  expect(started).toEqual(["done", "running"]);
  expect(result).toEqual({
    aborted: true,
    results: [
      { index: 0, status: "executed", exit_code: 0 },
      { index: 1, status: "failed", reason: "aborted" },
      { index: 2, status: "failed", reason: "aborted" },
    ],
  });
});
