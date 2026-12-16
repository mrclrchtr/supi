import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, openSync, readSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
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

// A lost notice must never stop the check, mask its result or prevent cleanup.
function bestEffort(action) {
  try {
    return action();
  } catch {
    return undefined;
  }
}

/** Only the outermost buffered check owns a progress channel. Land already provides one. */
export async function withProgress(env, run, emit = console.error) {
  if (!enabled(env) || env.DEVKIT_CAPACITY_PROGRESS_FILE) return run(env);
  const path = resolve(tmpdir(), `supi-capacity-${randomUUID()}`);
  const fd = bestEffort(() => openSync(path, "wx+", 0o600));
  if (fd === undefined) {
    console.warn("Cannot create a progress file; hk may buffer capacity notices.");
    return run(env);
  }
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
  const timer = setInterval(() => bestEffort(relay), 200);
  try {
    return await run({ ...env, DEVKIT_CAPACITY_PROGRESS_FILE: path });
  } finally {
    clearInterval(timer);
    bestEffort(relay);
    bestEffort(() => closeSync(fd));
    bestEffort(() => rmSync(path, { force: true }));
  }
}

async function launch(program, args, env) {
  let child;
  const interrupt = () => child?.kill("SIGINT");
  const terminate = () => child?.kill("SIGTERM");
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    child = spawn(program, args, { stdio: "inherit", env });
    const [code, signal] = await once(child, "exit");
    return code ?? 128 + (constants.signals[signal] ?? 1);
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
}

if (import.meta.main) {
  const [profile, ...args] = process.argv.slice(2);
  if (profile === "check") {
    process.exitCode = await withProgress(process.env, (env) =>
      launch("mise", ["exec", "--", "hk", "check", "--all", ...args], env),
    );
  } else {
    const command = await vitestCommand(profile, args, process.env);
    // Replace the launcher so cancellation reaches Devkit or Vitest directly on Unix.
    if (typeof process.execve === "function") {
      try {
        process.execve(process.execPath, [process.execPath, ...command], process.env);
      } catch {
        // Fall back to the same signal-forwarding launcher used on Windows.
      }
    }
    process.exitCode = await launch(process.execPath, command, process.env);
  }
}
