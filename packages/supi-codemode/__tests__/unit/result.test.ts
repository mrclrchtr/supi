import { expect, it, vi } from "vitest";
import { commandResult } from "../../src/tool/bash_batch/result.ts";

it("preserves Bash's file instead of saving incomplete output", () => {
  const data = {
    exit_code: 0,
    output: "x".repeat(501),
    truncated: true,
    full_output_path: "/original",
  };
  expect(commandResult(data, "")).toEqual({
    ...data,
    status: "executed",
    output: "x".repeat(500),
    clipped: true,
  });
});

it("keeps the exit and reports a spill failure without echoing private text", () => {
  vi.stubEnv("TMPDIR", "/nonexistent/supi-test/missing");
  try {
    expect(commandResult({ exit_code: 7, output: `${"x".repeat(2000)}private` }, "")).toMatchObject(
      {
        exit_code: 7,
        status: "executed",
        clipped: true,
        output: "x".repeat(2000),
        full_output_error: expect.any(String),
      },
    );
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([
  ["Command timed out after 0.1 seconds", "timeout"],
  [
    "Command timed out after 2 seconds. The shell exited with code 0 after 1 seconds, but background processes it started kept writing output until the timeout.",
    "timeout",
  ],
  ["Command aborted", "aborted"],
  ["Operation aborted", "aborted"],
  ["Command terminated without an exit code", "no_exit_code"],
  ["Command aborted\nunrecognized error", "other"],
])("reports only a coarse reason for %s", (message, reason) => {
  expect(commandResult(undefined, `secret output\n${message}`)).toEqual({
    status: "failed",
    reason,
  });
});
