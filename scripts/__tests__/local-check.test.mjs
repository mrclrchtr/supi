import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { vitestCommand, vitestInvocation, withProgress } from "../local-check.mjs";

const pilot = { SUPI_CAPACITY: "1" };
const cli = fileURLToPath(new URL("../local-check.mjs", import.meta.url));

// Run the actual cached hook without recursively starting Vitest. Capture its
// selector for discovery in the real checkout and trace both failure routes.
function exerciseGroups({ command, env }) {
  const cwd = mkdtempSync(join(tmpdir(), "supi-land-groups-"));
  try {
    const git = spawnSync("git", ["init", "-q"], { cwd, encoding: "utf8" });
    expect(git.status, git.stderr).toBe(0);
    copyFileSync("hk.pkl", join(cwd, "hk.pkl"));
    mkdirSync(join(cwd, "node_modules/vitest"), { recursive: true });
    mkdirSync(join(cwd, "packages/supi-tree-sitter"), { recursive: true });
    const input = join(cwd, "packages/supi-tree-sitter/input.ts");
    writeFileSync(input, "initial");
    expect(spawnSync("git", ["add", "hk.pkl", "packages"], { cwd }).status).toBe(0);
    const events = join(cwd, ".git/events");
    writeFileSync(
      join(cwd, "node_modules/vitest/vitest.mjs"),
      `
      import { appendFileSync } from "node:fs";
      const part = process.env.SUPI_LAND_REMAINDER ? "rest" : "pilot";
      appendFileSync(".git/events", JSON.stringify({part, args: process.argv.slice(3),
        output: process.env.HK_OUTPUT_DIR}) + "\\n");
      if (process.env.FAIL === part) process.exit(17);
    `,
    );
    function run(parts, fail = "", cache = "1") {
      writeFileSync(events, "");
      const result = spawnSync(process.execPath, [cli, ...command.slice(1)], {
        cwd,
        encoding: "utf8",
        timeout: 10000,
        env: {
          ...process.env,
          ...env,
          CI: "",
          FAIL: fail,
          HK_CACHE: cache,
          HK_CACHE_DIR: join(cwd, ".git/cache"),
          HK_OUTPUT_DIR: join(cwd, ".git/outer"),
        },
      });
      expect(result.status, result.stderr).toBe(fail ? 17 : 0);
      const rows = readFileSync(events, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(rows.map((row) => row.part)).toEqual(parts);
      return rows[0];
    }
    const first = run(["pilot"], "pilot");
    expect(first.output).toBeUndefined();
    run(["pilot", "rest"], "rest");
    run(["rest"]);
    writeFileSync(input, "changed");
    run(["pilot", "rest"]);
    run(["pilot", "rest"], "", "0");
    return first.args;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

it("partitions only the final hk run, keeping one reservation and all remaining tests", async () => {
  const land = { DEVKIT_LAND_ACTIVE: "1", DEVKIT_LAND_METRICS_FILE: "/tmp/metrics" };
  const full = await vitestInvocation("test:ai", [], {});
  const split = await vitestInvocation("land", [], land);
  expect(await vitestCommand("land", [], {})).toEqual(await vitestCommand("test:ai", [], {}));
  expect(await vitestCommand("land", [], { ...land, CI: "true" })).toEqual(full.command);
  expect(await vitestCommand("land", [], { ...land, ...pilot })).toEqual([
    "node_modules/@mrclrchtr/devkit/bin/devkit.mjs",
    "capacity",
    "run",
    "vitest",
    "--",
    process.execPath,
    ...split.command,
  ]);
  const list = (env, ...args) => {
    const result = spawnSync(
      process.execPath,
      [
        "node_modules/vitest/vitest.mjs",
        "list",
        "--filesOnly",
        ...(args.length ? args : ["--project=!servers"]),
      ],
      { env: { ...process.env, ...env, CI: "" }, encoding: "utf8" },
    );
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim().split("\n");
  };
  const group = list(land, ...exerciseGroups(split));
  expect(group.some((file) => file.includes("supi-tree-sitter"))).toBe(true);
  const remainder = list(split.env);
  expect(remainder.some((file) => file.includes("pi-runtime"))).toBe(true);
  const compare = (a, b) => a.localeCompare(b);
  expect(remainder.some((file) => file.endsWith("/review-workflow.test.ts"))).toBe(true);
  expect(remainder.some((file) => file.endsWith("/worktree-delegation.test.ts"))).toBe(true);
  expect([...group, ...remainder].sort(compare)).toEqual(list(full.env).sort(compare));
}, 15000);

it("passes Vitest CLI errors through without admission in CI", () => {
  const result = spawnSync(process.execPath, [cli, "test", "--unknown-option"], {
    env: { ...process.env, ...pilot, CI: "true", DEVKIT_CAPACITY_ACTIVE: "1" },
    encoding: "utf8",
  });
  expect(result.stderr).toMatch(/Unknown option/);
  expect(result.status).toBe(1);
});

it.skipIf(process.platform === "win32")(
  "returns the buffered check's signal as a failing exit code",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "supi-check-"));
    try {
      writeFileSync(
        join(dir, "mise"),
        '#!/bin/sh\necho "$DEVKIT_CAPACITY_PROGRESS_FILE"\nkill -TERM $$\n',
        { mode: 0o700 },
      );
      const result = spawnSync(process.execPath, [cli, "check", "--quiet"], {
        env: { ...process.env, ...pilot, CI: "", DEVKIT_CAPACITY_PROGRESS_FILE: "", PATH: dir },
        encoding: "utf8",
      });
      expect(result.status).toBe(143);
      expect(result.stdout.trim()).not.toBe("");
      expect(existsSync(result.stdout.trim())).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

it("keeps the check result even if the progress sink fails", async () => {
  let path;
  const result = await withProgress(
    pilot,
    (env) => {
      path = env.DEVKIT_CAPACITY_PROGRESS_FILE;
      appendFileSync(path, "waiting\n");
      return 17;
    },
    () => {
      throw new Error("closed sink");
    },
  );
  expect(result).toBe(17);
  expect(existsSync(path)).toBe(false);
});

it("runs both groups together and bypasses Pitchfork by default and in CI", async () => {
  const all = ["node_modules/vitest/vitest.mjs", "run"];
  expect(await vitestCommand("test:all", [], {})).toEqual(all);
  expect(await vitestCommand("test:all", [], { ...pilot, CI: "true" })).toEqual(all);
  const command = await vitestCommand("test:all:ai", [], pilot);
  expect(command.slice(command.indexOf("--") + 1)).toEqual([
    process.execPath,
    ...all,
    "--reporter=agent",
  ]);
});

it("reports the resolved worker limit only on reserved runs", async () => {
  expect((await vitestInvocation("test", [], pilot)).env).toEqual({
    ...pilot,
    DEVKIT_CAPACITY_WORKERS: expect.stringMatching(/^[1-9]\d*$/u),
  });
  expect((await vitestInvocation("test:ai", ["--maxWorkers=2"], pilot)).env).toEqual({
    ...pilot,
    DEVKIT_CAPACITY_WORKERS: "2",
  });
  expect((await vitestInvocation("test:all", ["--no-file-parallelism"], pilot)).env).toEqual({
    ...pilot,
    DEVKIT_CAPACITY_WORKERS: "1",
  });
  expect(
    (await vitestInvocation("test:ai", [], { ...pilot, VITEST_MAX_WORKERS: "3" })).env,
  ).toEqual({ ...pilot, VITEST_MAX_WORKERS: "3", DEVKIT_CAPACITY_WORKERS: "3" });
  expect((await vitestInvocation("test", ["scripts/__tests__"], pilot)).env).toEqual(pilot);
});

it("passes the worker limit environment to the capacity reservation", () => {
  const dir = mkdtempSync(join(tmpdir(), "supi-local-check-"));
  try {
    const bin = join(dir, "node_modules/@mrclrchtr/devkit/bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "devkit.mjs"),
      'process.stdout.write(process.env.DEVKIT_CAPACITY_WORKERS ?? "missing");\n',
    );
    const result = spawnSync(process.execPath, [cli, "test", "--maxWorkers=2"], {
      cwd: dir,
      env: {
        ...process.env,
        ...pilot,
        CI: "",
        VITEST_MAX_WORKERS: "",
        DEVKIT_CAPACITY_WORKERS: "",
      },
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("2");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  ["file", ["scripts/__tests__"]],
  ["project", ["--project=unit"]],
  ["short project", ["-p", "servers"]],
  ["name", ["-t", "hello world"]],
  ["watch", ["--watch"]],
  ["tag", ["--tags-filter=fast"]],
  ["failed", ["--lastFailed"]],
  ["changed", ["--changed"]],
  ["shard", ["--shard=1/2"]],
])("bypasses admission for %s selection", async (_, args) => {
  expect(await vitestCommand("test", args, pilot)).toEqual([
    "node_modules/vitest/vitest.mjs",
    "run",
    "--project=!servers",
    ...args,
  ]);
});

it("leaves an inherited progress channel to its owner", async () => {
  const env = { ...pilot, DEVKIT_CAPACITY_PROGRESS_FILE: "/outer/channel" };
  await withProgress(env, (child) => expect(child).toEqual(env));
});

it("relays only complete safe notices before the check ends and cleans up on failure", async () => {
  const lines = [];
  let path;
  await expect(
    withProgress(
      pilot,
      async (env) => {
        path = env.DEVKIT_CAPACITY_PROGRESS_FILE;
        appendFileSync(path, `bad\x1b[0m\n${"a".repeat(501)}\nbad\u2028line\nwaiting\nstart`);
        await vi.waitFor(() => expect(lines).toEqual(["waiting"]));
        appendFileSync(path, "ed\n");
        throw new Error("check failed");
      },
      (line) => lines.push(line),
    ),
  ).rejects.toThrow("check failed");
  expect(lines).toEqual(["waiting", "started"]);
  expect(existsSync(path)).toBe(false);
});

it("collects timings from one unsplit suite in CI and Land without changing direct runs", async () => {
  const timing = { SUPI_VITEST_REPORT: "test results.json" };
  const direct = await vitestCommand("test:ai", [], timing);
  expect(direct).not.toContain("--reporter=json");
  const args = ["--reporter=json", "--outputFile.json=test results.json"];
  expect(await vitestCommand("land", [], { ...timing, CI: "true" })).toEqual([...direct, ...args]);
  const env = {
    ...timing,
    ...pilot,
    DEVKIT_LAND_ACTIVE: "1",
    DEVKIT_LAND_METRICS_FILE: "/tmp/metrics",
    DEVKIT_LAND_FAILURE_REPORT: "failures.json",
  };
  const land = await vitestInvocation("land", [], env);
  expect(land).toEqual(await vitestInvocation("test:ai", args, env));
});

it.each([
  ["--includeTaskLocation", true],
  ["--no-include-task-location", false],
  ["--reporter=@mrclrchtr/devkit/vitest", true],
])("respects %s without duplicating Land options", async (arg, locations) => {
  const { parseCLI } = await import("vitest/node");
  const [, ...args] = await vitestCommand("test:ai", [arg], {
    DEVKIT_LAND_FAILURE_REPORT: "failures.json",
  });
  const { options } = parseCLI(["vitest", ...args]);
  expect(options.includeTaskLocation).toBe(locations);
  expect(options.reporter).toEqual(["agent", "@mrclrchtr/devkit/vitest"]);
});

it("reports Land failures alongside JSON timings without changing the suite or reservation", async () => {
  const args = ["--reporter=json", "--outputFile.json=timings.json"];
  const plain = await vitestInvocation("test:ai", args, pilot);
  const reported = await vitestInvocation("test:ai", args, {
    ...pilot,
    DEVKIT_LAND_FAILURE_REPORT: "failures.json",
  });
  expect(plain.command).not.toContain("--reporter=@mrclrchtr/devkit/vitest");
  expect(reported.command).toEqual([
    ...plain.command,
    "--includeTaskLocation",
    "--reporter=@mrclrchtr/devkit/vitest",
  ]);
  expect(reported.env.DEVKIT_CAPACITY_WORKERS).toBe(plain.env.DEVKIT_CAPACITY_WORKERS);
});

it("reserves once around the full agent run without interpreting reporter arguments", async () => {
  const args = ["--reporter=json", "--outputFile.json", "a $(echo x); b.json"];
  expect(await vitestCommand("test:ai", args, pilot)).toEqual([
    "node_modules/@mrclrchtr/devkit/bin/devkit.mjs",
    "capacity",
    "run",
    "vitest",
    "--",
    process.execPath,
    "node_modules/vitest/vitest.mjs",
    "run",
    "--project=!servers",
    "--reporter=agent",
    ...args,
  ]);
});
