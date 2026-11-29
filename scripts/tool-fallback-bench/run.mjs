#!/usr/bin/env node
/**
 * Tool fallback benchmark: run short tasks in a fresh fixture repository and measure whether the
 * agent views and changes files with Pi's `read`/`edit`/`write` or through bash, per prompt variant.
 *
 * Usage:
 *   node scripts/tool-fallback-bench/run.mjs --model <provider/id> [--extension <path>]...
 *     [--variants baseline,rules-v1] [--tasks <id,...>|tuning|held-out|all] [--repeat 3]
 *     [--concurrency 4] [--thinking medium] [--timeout-s 300] [--out <dir>] [--pi <binary>]
 *   node scripts/tool-fallback-bench/run.mjs --report <dir> [--tasks <id,...>|tuning|held-out|all]
 *
 * - Each run starts `pi -p` with no discovered extensions, context files, skills, or MCP servers.
 *   `--extension` loads what the model needs, such as a provider package. A variant other than
 *   `baseline` loads variant-extension.ts. Global Pi settings (shell prefix, auth) still apply.
 * - `--tasks` defaults to `tuning`: every task that is not held out.
 * - `--out` keeps fixtures, sessions, and `results.jsonl`; runs append, so one directory can
 *   collect several invocations. `--report` measures the recorded runs again and prints the table.
 */
import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { aggregate, analyzeRun, renderTable } from "./analyze.mjs";
import { createFixture, fixtureFiles } from "./fixture.mjs";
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
    pi: { type: "string", default: "pi" },
    report: { type: "string" },
  },
});

const VARIANT_EXTENSION = join(import.meta.dirname, "variant-extension.ts");
const FILES = Object.keys(fixtureFiles());

function selectTasks(selector) {
  if (selector === "all") return TASKS;
  if (selector === "tuning") return TASKS.filter((task) => !task.heldOut);
  if (selector === "quick") return TASKS.filter((task) => task.quick);
  if (selector === "held-out") return TASKS.filter((task) => task.heldOut);
  return selector.split(",").map((id) => {
    const task = TASKS.find((candidate) => candidate.id === id);
    if (!task) throw new Error(`Unknown task: ${id}`);
    return task;
  });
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

async function runOne({ task, variantId, index, out }) {
  const root = join(out, "runs", variantId, task.id, String(index));
  const dir = join(root, "repo");
  const sessions = join(root, "sessions");
  mkdirSync(sessions, { recursive: true });
  createFixture(dir, task.files);

  const variant = VARIANTS[variantId];
  const args = [
    "-ne",
    ...values.extension.flatMap((path) => [
      "-e",
      path.startsWith("builtin:") ? path : resolve(path),
    ]),
    ...(variant ? ["-e", VARIANT_EXTENSION] : []),
    ...["-nc", "-ns", "-np", "-na", "--no-mcp", "--no-themes", "--offline"],
    ...["--model", values.model, "--thinking", values.thinking],
    ...["--session-dir", sessions, "--mode", "json", "-p", ...[task.prompt].flat()],
  ];
  const env = { ...process.env, TOOL_FALLBACK_BENCH_VARIANT: JSON.stringify(variant ?? {}) };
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
  };

  const sessionFile = readdirSync(sessions).find((name) => name.endsWith(".jsonl"));
  if (code !== 0 || !sessionFile) {
    return { ...base, failure: `pi exited with ${code}: ${stderr.trim().slice(-300)}` };
  }
  return measure({ ...base, session: join(sessions, sessionFile) });
}

/**
 * Derive the metrics of a finished run from its session file and repository. Reports call this
 * again, so a change to the analysis applies to runs that were recorded earlier.
 */
function measure(record) {
  const { task: taskId, kind, variant, model, thinking, index, seconds, dir, session } = record;
  const base = { task: taskId, kind, variant, model, thinking, index, seconds, dir, session };
  const entries = readFileSync(session, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const changedFiles = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
    cwd: dir,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3).replace(/^.* -> /, ""));
  const task = TASKS.find((candidate) => candidate.id === taskId);
  const files = [...FILES, ...Object.keys(task.files ?? {})];
  const { answer, ...metrics } = analyzeRun(entries, { dir, files, changedFiles });
  if (metrics.stopReason !== "stop") {
    return { ...base, ...metrics, failure: `run ended with stopReason ${metrics.stopReason}` };
  }
  return {
    ...base,
    ...metrics,
    success: task.check({ dir, answer }),
    answerExcerpt: answer.slice(0, 400),
  };
}

/** Recorded runs of a result directory, measured again when their session still exists. */
function readRecords(dir) {
  return readFileSync(join(dir, "results.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .map((record) => (record.session && existsSync(record.session) ? measure(record) : record));
}

async function main() {
  if (values.report) {
    const ids = new Set(selectTasks(values.tasks ?? "all").map((task) => task.id));
    const records = readRecords(resolve(values.report)).filter((record) => ids.has(record.task));
    console.log(renderTable(aggregate(records)));
    return;
  }
  if (!values.model) throw new Error("--model is required (or --report <dir>).");
  const variantIds = values.variants.split(",");
  for (const id of variantIds) if (!(id in VARIANTS)) throw new Error(`Unknown variant: ${id}`);
  const tasks = selectTasks(values.tasks ?? "tuning");
  const out = values.out
    ? resolve(values.out)
    : mkdtempSync(join(tmpdir(), "tool-fallback-bench-"));
  mkdirSync(out, { recursive: true });
  const stamp = Date.now();

  // Interleave variants so provider-side drift during the batch hits them equally.
  const queue = [];
  for (let repeat = 0; repeat < Number(values.repeat); repeat++) {
    for (const task of tasks) {
      for (const variantId of variantIds)
        queue.push({ task, variantId, index: `${stamp}-${repeat}`, out });
    }
  }
  console.error(`${queue.length} runs → ${out}`);
  let finished = 0;
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const record = await runOne(job);
      appendFileSync(join(out, "results.jsonl"), `${JSON.stringify(record)}\n`);
      finished++;
      const state = record.failure
        ? `FAILED ${record.failure}`
        : record.success
          ? "solved"
          : "not solved";
      console.error(
        `[${finished}] ${record.variant} ${record.task}: ${state} (${record.seconds.toFixed(0)}s)`,
      );
    }
  };
  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
  console.log(renderTable(aggregate(readRecords(out))));
}

await main();
