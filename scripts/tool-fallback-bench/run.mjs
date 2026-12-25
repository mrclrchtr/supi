#!/usr/bin/env node
/**
 * Tool fallback benchmark: run short tasks in a fresh copy of a public repository and measure, per
 * prompt variant, whether the run solved its task and what it cost, and whether the agent used
 * Pi's `read`/`edit`/`write` or bash.
 *
 * Usage:
 *   node scripts/tool-fallback-bench/run.mjs --model <provider/id> [--extension <path>]...
 *     [--variants baseline,rules-v8-flat-scripts] [--tasks <id,...>|quick|reduce|all] [--repeat 3]
 *     [--control baseline] [--concurrency 4] [--thinking medium] [--timeout-s 300] [--out <dir> [--resume]]
 *     [--fixture-cache <dir>] [--pi <binary>]
 *   node scripts/tool-fallback-bench/run.mjs --report <dir> [--report <dir>]...
 *     [--tasks <id,...>|quick|reduce|all]
 *
 * - The fixture (fixture.mjs) is fetched once into `--fixture-cache`; later runs need no network.
 * - Each run starts `pi -p` with no discovered extensions, context files, skills, or MCP servers.
 *   `--extension` loads what the model needs, such as a provider package, or `builtin:codemode`
 *   for tasks that do not load it themselves. A variant other than `baseline` loads
 *   variant-extension.ts. Global Pi settings (shell prefix, auth) still apply.
 * - `--tasks` defaults to `quick`: three change tasks, 9 runs per variant with `--repeat 3`.
 *   Confirm a result with `all`. `reduce` runs the tasks whose naive view floods the context.
 *   The `--control` variant runs interleaved in the same batch.
 * - `--out` keeps fixtures and sessions under opaque run directories, and `results.jsonl`, which
 *   names the directory of each run; runs append, so one directory can
 *   collect several invocations. `--report` measures the recorded runs again and prints the
 *   table; given several times, it reports the runs of all directories together, still paired
 *   within a batch.
 * - Each run records the version of the `pi` binary, and the report names it. A version other
 *   than the workspace's Pi dependency, whose docs and sources this repository reads, is warned
 *   about before the batch starts.
 *
 * Before you test a prompt wording, follow "Wording experiments" in
 * docs/ops/tool-fallback-bench.md.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyzeRun, providerFailureOf } from "./analyze.mjs";
import { baseFiles, createFixture, defaultCacheDir, prepareTemplate } from "./fixture.mjs";
import { compareWithExpected, expectedChanges } from "./outcome.mjs";
import {
  aggregate,
  compareWithControl,
  renderComparison,
  renderErrors,
  renderScores,
  renderTable,
  scoreRows,
} from "./report.mjs";
import { TASKS } from "./tasks.mjs";
import { VARIANTS } from "./variants.mjs";

const { values } = parseArgs({
  options: {
    model: { type: "string" },
    extension: { type: "string", multiple: true, default: [] },
    variants: { type: "string", default: Object.keys(VARIANTS).join(",") },
    tasks: { type: "string" },
    repeat: { type: "string", default: "3" },
    concurrency: { type: "string", default: "4" },
    thinking: { type: "string", default: "medium" },
    "timeout-s": { type: "string", default: "300" },
    out: { type: "string" },
    resume: { type: "boolean" },
    pi: { type: "string", default: "pi" },
    control: { type: "string", default: "baseline" },
    "fixture-cache": { type: "string", default: defaultCacheDir() },
    report: { type: "string", multiple: true, default: [] },
  },
});

const VARIANT_EXTENSION = join(import.meta.dirname, "variant-extension.ts");
const REPOSITORY = resolve(import.meta.dirname, "../..");
const fixtureCache = resolve(values["fixture-cache"]);

/** Changes of each task's reference solution; computing them proves that the solution applies. */
const expectedByTask = new Map();
function expectedOf(task) {
  if (!expectedByTask.has(task.id))
    expectedByTask.set(task.id, expectedChanges(task, prepareTemplate(task.fixture, fixtureCache)));
  return expectedByTask.get(task.id);
}

function selectTasks(selector) {
  if (selector === "all") return TASKS;
  if (selector === "quick") return TASKS.filter((task) => task.quick);
  if (selector === "reduce") return TASKS.filter((task) => task.reduce);
  return selector.split(",").map((id) => {
    const task = TASKS.find((candidate) => candidate.id === id);
    if (!task) throw new Error(`Unknown task: ${id}`);
    return task;
  });
}

/** Paths of `--extension`, a task, and a variant as `-e` arguments, each extension once. */
function extensionArgs(task, variant) {
  const paths = [
    ...values.extension.map((path) => (path.startsWith("builtin:") ? path : resolve(path))),
    ...[...(task.extensions ?? []), ...(variant?.extensions ?? [])].map((path) =>
      path.startsWith("builtin:") ? path : join(REPOSITORY, path),
    ),
  ];
  return [...new Set(paths)].flatMap((path) => ["-e", path]);
}

/** Version the `pi` binary reports, or undefined when it cannot be run. */
function piVersion() {
  const { stdout, stderr } = spawnSync(values.pi, ["--version"], { encoding: "utf8" });
  return /\d+\.\d+\.\d+\S*/.exec(`${stdout ?? ""}${stderr ?? ""}`)?.[0];
}

/** Version of the Pi package this workspace depends on. */
function workspacePiVersion() {
  const manifest = join(REPOSITORY, "node_modules/@earendil-works/pi-coding-agent/package.json");
  return existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).version : undefined;
}

/** The version of the `pi` binary, after a warning when the workspace depends on another one. */
function checkedPiVersion() {
  const pi = piVersion();
  const expected = workspacePiVersion();
  if (pi !== expected) {
    console.error(
      `Warning: ${values.pi} is Pi ${pi ?? "of unknown version"}, the workspace depends on ${expected ?? "an uninstalled Pi"}.`,
    );
  }
  return pi;
}

function runPi(args, { cwd, env, timeoutMs }) {
  return new Promise((done) => {
    const child = spawn(values.pi, args, { cwd, env, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", (error) => done({ code: null, stderr: String(error) }));
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, stderr });
    });
  });
}

async function runOne({ task, variantId, index, out, pi }) {
  // The agent sees its working directory, so the path must not name the variant or the task: a
  // directory called `truncate-v1/reduce-long-lines` made runs limit line lengths unprompted.
  // A retry gets a fresh fixture without overwriting the previous session.
  mkdirSync(join(out, "runs"), { recursive: true });
  const root = mkdtempSync(join(out, "runs", "run-"));
  const dir = join(root, "repo");
  const sessions = join(root, "sessions");
  mkdirSync(sessions, { recursive: true });
  createFixture(dir, prepareTemplate(task.fixture, fixtureCache), task.setup);

  const variant = VARIANTS[variantId];
  const args = [
    "-ne",
    ...extensionArgs(task, variant),
    ...(variant ? ["-e", VARIANT_EXTENSION] : []),
    ...["-nc", "-ns", "-np", "-na", "--no-mcp", "--no-themes", "--offline"],
    ...["--model", values.model, "--thinking", values.thinking],
    ...["--session-dir", sessions, "--mode", "json", "-p", ...[task.prompt].flat()],
  ];
  const env = {
    ...process.env,
    ...task.env,
    TOOL_FALLBACK_BENCH_VARIANT: JSON.stringify(variant ?? {}),
  };
  const started = Date.now();
  const { code, stderr } = await runPi(args, {
    cwd: dir,
    env,
    timeoutMs: Number(values["timeout-s"]) * 1000,
  });
  const seconds = (Date.now() - started) / 1000;
  const base = {
    task: task.id,
    kind: task.kind,
    variant: variantId,
    model: values.model,
    thinking: values.thinking,
    index,
    seconds,
    dir,
    ...(pi ? { pi } : {}),
  };

  const sessionFile = readdirSync(sessions).find((name) => name.endsWith(".jsonl"));
  if (code !== 0 || !sessionFile) {
    const providerFailure =
      providerFailureOf(stderr) ??
      (sessionFile ? terminalFailure(join(sessions, sessionFile)) : undefined);
    return {
      ...base,
      providerFailure,
      failure: providerFailure ?? `pi exited with ${code}: ${stderr.trim().slice(-300)}`,
    };
  }
  return measure({ ...base, session: join(sessions, sessionFile) });
}

/** A failing Pi process can persist the provider diagnostic only in its session. */
function terminalFailure(session) {
  const lines = readFileSync(session, "utf8").trim().split("\n");
  for (const line of lines.reverse()) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.message?.role === "assistant") {
      return entry.message.stopReason === "error"
        ? providerFailureOf(entry.message.errorMessage)
        : undefined;
    }
  }
}

/**
 * Derive the metrics of a finished run from its session file and repository. Reports call this
 * again, so a change to the analysis applies to runs that were recorded earlier.
 */
function measure(record) {
  const { task: taskId, kind, variant, model, thinking, index, seconds, dir, session, pi } = record;
  const base = { task: taskId, kind, variant, model, thinking, index, seconds, dir, session };
  if (pi) base.pi = pi;
  const entries = readFileSync(session, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const task = TASKS.find((candidate) => candidate.id === taskId);
  const files = baseFiles(dir);
  const { changedFiles, strayFiles, problems } = compareWithExpected(dir, expectedOf(task), files);
  const { answer, ...metrics } = analyzeRun(entries, { dir, files, changedFiles });
  if (metrics.stopReason !== "stop") {
    return {
      ...base,
      ...metrics,
      failure: metrics.providerFailure ?? `run ended with stopReason ${metrics.stopReason}`,
    };
  }
  const score = task.score?.({ answer });
  const answerAccepted = score ? score.f1 >= (task.minF1 ?? 0) : (task.check?.({ answer }) ?? true);
  return {
    ...base,
    ...metrics,
    ...(score ? { score } : {}),
    success: problems.length === 0 && answerAccepted,
    problems: answerAccepted ? problems : [...problems, "answer not accepted"],
    strayFiles,
    answerExcerpt: answer.slice(0, 400),
  };
}

function runKey(variant, task, index) {
  return JSON.stringify([variant, task, index]);
}

/** Retries retain their pairing index. Only the latest attempt contributes to scores. */
function latestRuns(dir) {
  const records = new Map();
  for (const line of readFileSync(join(dir, "results.jsonl"), "utf8").split("\n")) {
    if (!line) continue;
    const record = JSON.parse(line);
    records.set(runKey(record.variant, record.task, record.index), record);
  }
  return records;
}

/** Resume only the latest invocation and reject changes to the experiment, not worker settings. */
function batchStamp(out, tasks, variantIds, pi) {
  const file = join(out, "batch.json");
  const config = JSON.stringify({
    model: values.model,
    thinking: values.thinking,
    pi,
    extensions: values.extension,
    tasks,
    variants: variantIds.map((id) => [id, VARIANTS[id]]),
    repeat: values.repeat,
  });
  const fingerprint = createHash("sha256").update(config).digest("hex");
  if (values.resume) {
    if (!existsSync(file)) throw new Error(`Cannot resume: no batch.json in ${out}.`);
    const batch = JSON.parse(readFileSync(file, "utf8"));
    if (batch.fingerprint !== fingerprint)
      throw new Error("Cannot resume: benchmark configuration changed.");
    return batch.stamp;
  }
  const stamp = Date.now();
  writeFileSync(file, JSON.stringify({ stamp, fingerprint }));
  return stamp;
}

/**
 * Re-measure older sessions for the selected tasks, but reuse the results just written by
 * this dispatch. A retry has a fresh session path even when it reuses the same pairing index.
 */
function readRecords(dir, taskIds, measured = new Set()) {
  return [...latestRuns(dir).values()]
    .filter((record) => taskIds.has(record.task))
    .map((record) => {
      if (!record.session || measured.has(record.session) || !existsSync(record.session)) {
        return record;
      }
      return measure(record);
    });
}

/**
 * The Pi versions of the runs, then the per-variant table and the paired differences to the
 * control of the same batch.
 */
function report(records) {
  const comparison = compareWithControl(records, values.control);
  const versions = [...new Set(records.map((record) => record.pi ?? "not recorded"))].sort((a, b) =>
    a.localeCompare(b),
  );
  const tables = [`Pi: ${versions.join(", ")}`, renderTable(aggregate(records))];
  if (comparison.length > 0) tables.push(renderComparison(comparison, values.control));
  const scores = scoreRows(records, values.control);
  if (scores.length > 0) tables.push(renderScores(scores, values.control));
  const errors = renderErrors(records);
  if (errors) tables.push(errors);
  return tables.join("\n\n");
}

function pendingJobs(tasks, variantIds, out, pi) {
  const stamp = batchStamp(out, tasks, variantIds, pi);
  const previous =
    values.resume && existsSync(join(out, "results.jsonl")) ? latestRuns(out) : new Map();
  // Interleave variants so provider-side drift during the batch hits them equally.
  const queue = [];
  for (let repeat = 0; repeat < Number(values.repeat); repeat++) {
    for (const task of tasks) {
      for (const variantId of variantIds) {
        const index = `${stamp}-${repeat}`;
        const prior = previous.get(runKey(variantId, task.id, index));
        if (!prior || prior.failure) queue.push({ task, variantId, index, out, pi });
      }
    }
  }
  return queue;
}

function runState(record) {
  if (record.failure) return `FAILED ${record.failure}`;
  if (record.success) return "solved";
  return `not solved: ${record.problems.join("; ")}`;
}

async function main() {
  if (values.report.length > 0) {
    const ids = new Set(selectTasks(values.tasks ?? "all").map((task) => task.id));
    console.log(report(values.report.flatMap((dir) => readRecords(resolve(dir), ids))));
    return;
  }
  if (!values.model) throw new Error("--model is required (or --report <dir>).");
  if (values.resume && !values.out) throw new Error("--resume requires --out <dir>.");
  for (const option of ["repeat", "concurrency"]) {
    if (!Number.isSafeInteger(Number(values[option])) || Number(values[option]) < 1)
      throw new Error(`--${option} must be a positive integer.`);
  }
  const variantIds = [...new Set(values.variants.split(","))];
  for (const id of variantIds) if (!(id in VARIANTS)) throw new Error(`Unknown variant: ${id}`);
  const tasks = [...new Set(selectTasks(values.tasks ?? "quick"))];
  for (const task of tasks) expectedOf(task);
  const out = values.out
    ? resolve(values.out)
    : mkdtempSync(join(tmpdir(), "tool-fallback-bench-"));
  mkdirSync(out, { recursive: true });
  const pi = checkedPiVersion();
  const queue = pendingJobs(tasks, variantIds, out, pi);
  console.error(`${queue.length} runs → ${out}`);
  const measured = await dispatch(queue, out);
  console.log(report(readRecords(out, new Set(TASKS.map((task) => task.id)), measured)));
}

async function dispatch(queue, out) {
  const results = join(out, "results.jsonl");
  const measured = new Set();
  let finished = 0;
  let providerFailures = 0;
  let failures = 0;
  const worker = async () => {
    while (queue.length && providerFailures < 2) {
      const record = await runOne(queue.shift());
      appendFileSync(results, `${JSON.stringify(record)}\n`);
      if (record.session) measured.add(record.session);
      if (record.failure) failures++;
      if (record.providerFailure && ++providerFailures === 2) {
        console.error("Repeated provider failures; stopping dispatch and waiting for active runs.");
      }
      finished++;
      const state = runState(record);
      console.error(
        `[${finished}] ${record.variant} ${record.task}: ${state} (${record.seconds.toFixed(0)}s)`,
      );
    }
  };
  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
  if (failures) {
    process.exitCode = 1;
    console.error(
      `${failures} failed, ${queue.length} not started. Repeat the command with --out ${out} and --resume.`,
    );
  }
  return measured;
}

await main();
