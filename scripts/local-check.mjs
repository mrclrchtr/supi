import childProcess, { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, existsSync, openSync, readFileSync, readSync, rmSync } from "node:fs";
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

/** Env vars that change how Vitest resolves the worker limit. */
const workerEnv = ["CI", "VITEST_MAX_WORKERS"];

/** Resolve the largest maxWorkers of the projects selected for a full suite. */
async function resolveWorkerLimit(profile, args, env) {
  try {
    const { parseCLI, resolveConfig } = await import("vitest/node");
    const { filter, options } = parseCLI(["vitest", "run", ...profiles[profile], ...args]);
    const saved = { ...process.env };
    try {
      for (const key of workerEnv) {
        if (env[key] === undefined) delete process.env[key];
        else process.env[key] = env[key];
      }
      const config = await resolveConfig(options, {}, undefined, filter);
      const limits = config.test.resolvedProjects?.length
        ? config.test.resolvedProjects
            .filter((entry) => !entry.hidden)
            .map((entry) => entry.projectConfig.maxWorkers)
        : [config.test.maxWorkers];
      const positive = limits.filter((limit) => Number.isSafeInteger(limit) && limit > 0);
      return positive.length ? Math.max(...positive) : undefined;
    } finally {
      for (const key of Object.keys(process.env)) {
        if (!(key in saved)) delete process.env[key];
      }
      Object.assign(process.env, saved);
    }
  } catch {
    // Telemetry is optional; never fail or distort the run when resolution is unavailable.
    return undefined;
  }
}

// Individual integration files above 5 s in CI run 50263407018. New tests run by default.
const slowFiles = {
  "supi-agent": ["worktree-delegation"],
  "supi-review": [
    "background-review",
    "background-review-collection",
    "background-review-lifecycle",
    "background-review-visibility",
    "review-feedback-report",
    "review-follow-up",
    "review-follow-up-background",
    "review-follow-up-change",
    "review-follow-up-criteria",
    "review-follow-up-multi-task",
    "review-follow-up-production",
    "review-follow-up-reconciliation",
    "review-pilot-measurement",
    "review-pilot-recovery",
    "review-scope",
    "review-workflow",
    "verification-delta",
  ],
};

/** Include test helpers and child-process dependencies, not just imports visible to Vitest. */
function affected(pkg, changed, seen = new Set()) {
  if (changed.has(pkg)) return true;
  if (seen.has(pkg)) return false;
  seen.add(pkg);
  const manifest = JSON.parse(readFileSync(`packages/${pkg}/package.json`, "utf8"));
  const deps = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies,
    ...manifest.optionalDependencies,
  };
  return Object.keys(deps).some(
    (name) => name.startsWith("@mrclrchtr/supi-") && affected(name.split("/")[1], changed, seen),
  );
}

/** Only Land's final check has a rebased, committed range. */
function finalLand(env) {
  return !env.CI && env.DEVKIT_LAND_ACTIVE === "1" && !!env.DEVKIT_LAND_METRICS_FILE;
}

/** Keep both sides of renames when determining affected packages. */
function landChanges(env) {
  if (!finalLand(env)) return null;
  try {
    const diff = childProcess.execFileSync(
      "git",
      ["diff", "--name-only", "-z", "--no-renames", "refs/heads/main", "HEAD", "--"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const paths = diff.split("\0").filter(Boolean);
    return paths.length ? paths : null;
  } catch {
    return null;
  }
}

/** Only skip known independent trees. New paths and root tooling changes require OpenTofu. */
export function needsTerraform(env) {
  const paths = landChanges(env);
  return (
    !paths ||
    paths.some(
      (path) =>
        !/^(?:packages|docs|skills|assets|screenshots|scripts\/__tests__)\//.test(path) &&
        !/^(?:[^/]+\.md|vitest\.config\.ts|scripts\/test-profile\.mjs)$/.test(path),
    )
  );
}

function landExclusions(env) {
  const paths = landChanges(env);
  if (!paths) return [];
  try {
    const changed = new Set();
    for (const path of paths) {
      if (/^(docs\/.*|[^/]+)\.md$/.test(path)) continue;
      const match = /^packages\/(supi-[a-z-]+)\/(.+)$/.exec(path);
      if (!match || match[2] === "package.json" || !existsSync(`packages/${match[1]}/package.json`))
        return [];
      changed.add(match[1]);
    }
    return Object.entries(slowFiles).flatMap(([pkg, files]) =>
      affected(pkg, changed)
        ? []
        : files.map((file) => `packages/${pkg}/__tests__/integration/${file}.test.ts`),
    );
  } catch {
    return [];
  }
}

/** Command and environment for a single suite, including both worker groups for test:all. */
export async function vitestInvocation(profile, args, env) {
  const split = profile === "land" && finalLand(env) && !args.length;
  if (profile === "land") profile = "test:ai";
  const run = ["node_modules/vitest/vitest.mjs", "run", ...profiles[profile], ...args];
  // The selection belongs to this invocation only, never to a parent shell or check.
  if (env.SUPI_LAND_EXCLUDE !== undefined) {
    env = { ...env };
    delete env.SUPI_LAND_EXCLUDE;
  }
  if (profile === "test:ai" && !args.length) {
    if (!env.CI && env.DEVKIT_LAND_FAILURE_REPORT) {
      run.push("--includeTaskLocation", "--reporter=@mrclrchtr/devkit/vitest");
    }
    const exclusions = landExclusions(env);
    if (split) {
      // Wrap both executions in the same capacity reservation, even on a cache hit.
      run.unshift("scripts/local-check.mjs", "land-groups");
      exclusions.push("packages/supi-tree-sitter/**");
    }
    if (exclusions.length) env = { ...env, SUPI_LAND_EXCLUDE: exclusions.join(":") };
  }
  if (!enabled(env) || !(await fullSuite(args))) return { command: run, env };
  const workers = await resolveWorkerLimit(profile, args, env);
  return {
    command: [
      "node_modules/@mrclrchtr/devkit/bin/devkit.mjs",
      "capacity",
      "run",
      "vitest",
      "--",
      process.execPath,
      ...run,
    ],
    env: workers === undefined ? env : { ...env, DEVKIT_CAPACITY_WORKERS: String(workers) },
  };
}

/** Node arguments for a single suite, including both worker groups for test:all. */
export async function vitestCommand(profile, args, env) {
  return (await vitestInvocation(profile, args, env)).command;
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
  if (profile === "land-groups") {
    // Only the remainder may inherit the diff-dependent exclusions. Stop on failure
    // so the second reporter never overwrites the first group's diagnostics.
    // Nested hk must not replace the outer check's private step logs.
    const { SUPI_LAND_EXCLUDE, HK_OUTPUT_DIR, ...env } = process.env;
    process.exitCode =
      (await launch("hk", ["run", "land-tree-sitter", "--all"], env)) ||
      (await launch(process.execPath, args, process.env));
  } else if (profile === "terraform") {
    if (needsTerraform(process.env)) {
      process.exitCode = await launch("pnpm", ["-s", "terraform:check"], process.env);
    }
  } else if (profile === "check") {
    process.exitCode = await withProgress(process.env, (env) =>
      launch("mise", ["exec", "--", "hk", "check", "--all", ...args], env),
    );
  } else {
    const { command, env } = await vitestInvocation(profile, args, process.env);
    // Replace the launcher so cancellation reaches Devkit or Vitest directly on Unix.
    if (typeof process.execve === "function") {
      try {
        process.execve(process.execPath, [process.execPath, ...command], env);
      } catch {
        // Fall back to the same signal-forwarding launcher used on Windows.
      }
    }
    process.exitCode = await launch(process.execPath, command, env);
  }
}
