import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, openSync, readSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";

const profiles = {
  test: ["--project=!servers"],
  "test:ai": ["--project=!servers", "--reporter=agent"],
  "test:all": [],
  "test:all:ai": ["--reporter=agent"],
};

function enabled(env) {
  return env.SUPI_CAPACITY === "1" && !env.CI;
}

// Parse user options only: the built-in !servers exclusion is a full suite.
async function fullSuite(args) {
  if (!args.length) return true;
  if (args.some((arg) => ["--help", "-h", "--version", "-v"].includes(arg))) return false;
  const { parseCLI } = await import("vitest/node");
  const { filter, options } = parseCLI(["vitest", "run", ...args]);
  const selectors = [
    "project",
    "testNamePattern",
    "tagsFilter",
    "exclude",
    "shard",
    "changed",
    "sinceLastRun",
    "lastFailed",
    "dir",
    "root",
    "config",
    "watch",
    "standalone",
    "mergeReports",
    "listTags",
    "clearCache",
  ];
  return !filter.length && !selectors.some((key) => options[key]) && !options.typecheck?.only;
}

/** Node arguments for a single suite, including both worker groups for test:all. */
export async function vitestCommand(profile, args, env) {
  const run = ["node_modules/vitest/vitest.mjs", "run", ...profiles[profile], ...args];
  if (!enabled(env) || !(await fullSuite(args))) return run;
  return [
    "node_modules/@mrclrchtr/devkit/bin/devkit.mjs",
    "capacity",
    "run",
    "vitest",
    "--",
    process.execPath,
    ...run,
  ];
}

/** Only the outermost buffered check owns a progress channel. Land already provides one. */
export async function withProgress(env, run, emit = console.error) {
  if (!enabled(env) || env.DEVKIT_CAPACITY_PROGRESS_FILE) return run(env);
  const path = resolve(tmpdir(), `supi-capacity-${randomUUID()}`);
  const fd = openSync(path, "wx+", 0o600);
  const buffer = Buffer.alloc(8192);
  const decoder = new StringDecoder("utf8");
  let pending = "";
  function relay() {
    const size = readSync(fd, buffer);
    if (!size) return;
    const lines = (pending + decoder.write(buffer.subarray(0, size))).split("\n");
    // Retain at most one overlong line marker until the next newline.
    pending = lines.pop().slice(0, 1002);
    for (const line of lines) {
      if (/^[^\p{Cc}\p{Cf}\u2028\u2029]{1,500}$/u.test(line)) emit(line);
    }
  }
  const timer = setInterval(relay, 200);
  try {
    return await run({ ...env, DEVKIT_CAPACITY_PROGRESS_FILE: path });
  } finally {
    clearInterval(timer);
    relay();
    closeSync(fd);
    rmSync(path, { force: true });
  }
}

async function launch(program, args, env) {
  const child = spawn(program, args, { stdio: "inherit", env });
  const interrupt = () => child.kill("SIGINT");
  const terminate = () => child.kill("SIGTERM");
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    return await once(child, "exit");
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
}

if (import.meta.main) {
  const [profile, ...args] = process.argv.slice(2);
  let result;
  if (profile === "check") {
    result = await withProgress(process.env, (env) =>
      launch("mise", ["exec", "--", "hk", "check", "--all", ...args], env),
    );
  } else {
    const command = await vitestCommand(profile, args, process.env);
    // Replace the launcher so cancellation reaches Devkit or Vitest directly on Unix.
    if (process.platform !== "win32") {
      process.execve(process.execPath, [process.execPath, ...command], process.env);
    }
    result = await launch(process.execPath, command, process.env);
  }
  const [code, signal] = result;
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code;
}
