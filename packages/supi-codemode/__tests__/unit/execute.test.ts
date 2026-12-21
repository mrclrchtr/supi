import { expect, it } from "vitest";
import { runBatch } from "../../src/tool/bash_batch/execute.ts";
import { batchStatuses, rememberBatch } from "../../src/tool/bash_batch/status.ts";

it("retains only recent outcomes without labels or output", () => {
  for (let i = 0; i <= 256; i++) {
    rememberBatch(`batch-${i}`, {
      results: [
        { index: 0, label: "private", status: "executed", exit_code: 3, output: "private" },
        { index: 1, status: "failed", reason: "timeout" },
      ],
    });
  }
  expect(batchStatuses("batch-0")).toBeUndefined();
  expect(batchStatuses("batch-1")).toEqual([3, "timeout"]);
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
