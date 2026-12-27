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
