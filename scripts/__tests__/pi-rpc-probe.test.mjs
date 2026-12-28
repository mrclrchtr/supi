import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const probe = fileURLToPath(new URL("../pi-rpc-probe.mjs", import.meta.url));

function run(successfulTool, ...flags) {
  const dir = mkdtempSync(join(tmpdir(), "rpc-probe-"));
  try {
    writeFileSync(
      join(dir, "pi"),
      `#!/bin/sh
read -r request
echo '{"type":"response","id":"probe-1","success":true}'
echo '{"type":"tool_execution_end","toolName":"review_run","isError":true}'
echo '{"type":"tool_execution_end","toolName":"${successfulTool}","isError":false}'
echo '{"type":"agent_settled"}'
read -r stop || exit 0
`,
      { mode: 0o755 },
    );
    return spawnSync(
      process.execPath,
      [probe, "--events", join(dir, "events"), "--idle-ms", "0", ...flags, "--", "review"],
      {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
        encoding: "utf8",
        timeout: 5000,
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("accepts a successful retry and counts all completed calls", () => {
  const result = run("review_run", "--require-tool", "review_run");
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("1 succeeded, 1 failed");
});

it("fails on a tool error even if the retry succeeds when requested", () => {
  const result = run("review_run", "--fail-on-tool-error");
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("1 failed");
});

it("requires a success for each named tool", () => {
  const result = run("read", "--require-tool", "review_run", "--require-tool", "read");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("required tools: review_run");
});
