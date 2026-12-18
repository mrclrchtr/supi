import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { loadIntervals, readCounters } from "./language-baseline/runner-load.mjs";

const usage =
  "pnpm test:profile [--runs N] [--workers N] [--processes] [--compare main] [file filters...]\n" +
  "pnpm test:profile --report vitest-results.json [--top N]";
const key = ({ report, location, name }) => JSON.stringify([report, location, name]);

function summarize(samplesMs) {
  const sorted = samplesMs.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { samplesMs, medianMs, minMs: sorted[0], maxMs: sorted.at(-1) };
}

function add(rows, row, duration, index) {
  const id = key(row);
  const entry = rows.get(id) ?? { ...row, samplesMs: [] };
  if (entry.samplesMs.length !== index || !Number.isFinite(duration) || duration < 0) {
    throw new Error(`Inconsistent sample in run ${index + 1}: ${id}`);
  }
  entry.samplesMs.push(duration);
  rows.set(id, entry);
}

// Parameterized cases can share a title. Use their declaration order within the file.
function addTests(cases, file, index) {
  const counts = new Map();
  for (const test of file.assertionResults) {
    const name = test.fullName;
    const occurrence = (counts.get(name) ?? 0) + 1;
    counts.set(name, occurrence);
    if (test.status !== "passed") continue;
    const report = occurrence === 1 ? "vitest" : `vitest:${occurrence}`;
    add(cases, { report, location: file.name, name }, test.duration, index);
  }
}

/** Align Vitest samples by case, using Octalog's benchmark identity and sample format. */
export function summarizeRuns(runs) {
  const cases = new Map();
  const files = new Map();
  for (const [index, run] of runs.entries()) {
    for (const file of run.testResults) {
      add(files, { location: file.name }, file.endTime - file.startTime, index);
      addTests(cases, file, index);
    }
  }
  if (!cases.size) throw new Error("No passing tests to profile.");
  const rows = (items) =>
    Array.from(items.values(), (row) => {
      if (row.samplesMs.length !== runs.length) throw new Error(`Missing sample: ${key(row)}`);
      return { ...row, ...summarize(row.samplesMs) };
    }).sort((a, b) => b.medianMs - a.medianMs);
  return { tests: rows(cases), fileTimes: rows(files) };
}

/** Opt-in probes count starts, not sampled PIDs. Never record arguments or environments. */
function countProcesses(dir, env) {
  const git = execFileSync("which", ["git"], { encoding: "utf8", env }).trim();
  mkdirSync(join(dir, "real"));
  symlinkSync(git, join(dir, "real/git"));
  writeFileSync(
    join(dir, "git"),
    `#!/bin/sh
printf . >> "\${0%/*}/git-count"
exec "\${0%/*}/real/git" "$@"
`,
    { mode: 0o755 },
  );
  env.PATH = `${dir}:${env.PATH}`;
  const preload = join(dir, "count.cjs");
  writeFileSync(
    preload,
    `if (require("node:worker_threads").isMainThread) require("node:fs").appendFileSync(__dirname + "/node-count", ".");\n`,
  );
  env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ""} --require=${JSON.stringify(preload)}`;
  return () => ({
    git: statSync(join(dir, "git-count"), { throwIfNoEntry: false })?.size ?? 0,
    node: statSync(join(dir, "node-count")).size,
  });
}

function sample(cwd, filters, { workers, processes }) {
  const dir = mkdtempSync(join(tmpdir(), "supi-profile-"));
  try {
    const output = join(dir, "vitest.json");
    const env = { ...process.env, PATH: `${join(cwd, "node_modules/.bin")}:${process.env.PATH}` };
    delete env.VITEST_MAX_WORKERS;
    const counts = processes ? countProcesses(dir, env) : undefined;
    const before = readCounters();
    const result = spawnSync(
      "/usr/bin/time",
      [
        "-p",
        process.execPath,
        "node_modules/vitest/vitest.mjs",
        "run",
        "--project=!servers",
        `--maxWorkers=${workers}`,
        "--reporter=agent",
        "--reporter=json",
        `--outputFile.json=${output}`,
        ...filters,
      ],
      { cwd, env, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
    );
    const after = readCounters();
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(
        `Vitest failed (${result.signal ?? result.status})\n${result.stdout}${result.stderr}`,
      );
    const time = result.stderr.trim().match(/real\s+([\d.]+)\s+user\s+([\d.]+)\s+sys\s+([\d.]+)$/u);
    if (!time) throw new Error(`Unexpected /usr/bin/time output: ${result.stderr}`);
    const { testResults } = JSON.parse(readFileSync(output, "utf8"));
    for (const file of testResults) file.name = relative(cwd, file.name);
    const [load] = loadIntervals([before, after]);
    if (!load) throw new Error("No elapsed CPU counters for this run.");
    const metrics = {
      wallMs: Math.round(Number(time[1]) * 1000),
      cpuMs: Math.round((Number(time[2]) + Number(time[3])) * 1000),
      busyCores: load.busyCores,
      ...counts?.(),
    };
    return { metrics, testResults };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/** Compare only an existing, clean main checkout. Never switch branches or install packages. */
function mainCheckout() {
  const record = git(process.cwd(), "worktree", "list", "--porcelain", "-z")
    .split("\0\0")
    .find((entry) => entry.split("\0").includes("branch refs/heads/main"));
  if (!record) throw new Error("Comparison needs main checked out in another worktree.");
  const cwd = record.split("\0")[0].slice("worktree ".length);
  if (cwd === process.cwd()) throw new Error("Run --compare main from a branch worktree.");
  return cwd;
}

/** Allow profiling uncommitted edits, but reject revision or working tree status changes
 * between samples. A main baseline must be clean throughout. */
function checkout(cwd, baseline = false) {
  const revision = git(cwd, "rev-parse", "HEAD");
  const status = () => git(cwd, "status", "--porcelain=v2", "--untracked-files=all");
  const initial = status();
  if (baseline && initial) throw new Error("The main checkout is dirty.");
  return {
    cwd,
    revision,
    dirty: Boolean(initial),
    runs: [],
    check() {
      if (git(cwd, "rev-parse", "HEAD") !== revision || status() !== initial) {
        throw new Error(`Checkout changed during profiling: ${cwd}`);
      }
    },
  };
}

function profile({ runs, revision, dirty }, options) {
  const { tests, fileTimes } = summarizeRuns(runs);
  const files = fileTimes.map((row) => row.location).sort();
  return {
    suite: files.every((file) => file.startsWith("scripts/")) ? "scripts" : "app",
    files,
    runs: runs.length,
    workers: options.workers,
    cores: availableParallelism(),
    factor: 0,
    loops: 0,
    tests,
    fileTimes,
    samples: runs.map((run) => run.metrics),
    revision,
    dirty,
  };
}

/** Index baseline rows only if both checkouts exercised the same files and passing cases. */
export function matchingRows(current, baseline) {
  const previous = new Map();
  if (baseline) {
    for (const field of ["fileTimes", "tests"]) {
      for (const row of baseline[field]) previous.set(key(row), row);
      if (
        current[field].length !== baseline[field].length ||
        current[field].some((row) => !previous.has(key(row)))
      ) {
        throw new Error(`Different ${field} in main and current checkout.`);
      }
    }
  }
  return previous;
}

function display(current, baseline) {
  const previous = matchingRows(current, baseline);
  const format = (row) => {
    const { medianMs, minMs, maxMs } = row;
    const wide = maxMs - minMs > medianMs / 2;
    return `${medianMs.toFixed(2)} [${minMs.toFixed(2)}–${maxMs.toFixed(2)}]${wide ? " (wide)" : ""}`;
  };
  const comparison = (row, before) => {
    if (!before) return format(row);
    const delta = before.medianMs
      ? ` (${((row.medianMs / before.medianMs - 1) * 100).toFixed(1)}%)`
      : "";
    return `${format(before)} → ${format(row)}${delta}`;
  };
  console.log(`Vitest: median [min–max]${baseline ? " (main → current)" : ""}`);
  for (const metric of Object.keys(current.samples[0])) {
    const stats = (data) => summarize(data.samples.map((s) => s[metric]));
    console.log(`  ${metric}: ${comparison(stats(current), baseline && stats(baseline))}`);
  }
  for (const field of ["fileTimes", "tests"]) {
    console.log(`Slowest ${field === "fileTimes" ? "files" : "tests"} (ms):`);
    for (const row of current[field].slice(0, 5)) {
      const title = row.name ? ` ${row.name}` : "";
      console.log(`  ${comparison(row, previous.get(key(row)))} ${row.location}${title}`);
    }
  }
}

function timedAssertions(file) {
  let sum = null;
  for (const test of file.assertionResults) {
    if (test.duration == null && !["passed", "failed"].includes(test.status)) continue;
    if (!Number.isFinite(test.duration) || test.duration < 0) {
      throw new Error(`Invalid assertion duration in ${file.name}`);
    }
    sum = (sum ?? 0) + test.duration;
  }
  return sum;
}

/** Rank timed assertions in a saved Vitest JSON report, independent of the runner's checkout path. */
export function formatReport(report, top) {
  const packages = new Map();
  const files = new Map();
  let total = 0;
  if (!Array.isArray(report?.testResults)) throw new Error("Expected a Vitest JSON report.");
  for (const file of report.testResults) {
    const path = file.name.replaceAll("\\", "/");
    const location = path.match(/(?:^|\/)(packages\/[^/]+\/.+|scripts\/.+)$/)?.[1] ?? path;
    const pkg = location.startsWith("packages/") ? location.split("/")[1] : "(workspace)";
    const ms = timedAssertions(file);
    if (ms === null) continue;
    files.set(location, (files.get(location) ?? 0) + ms);
    packages.set(pkg, (packages.get(pkg) ?? 0) + ms);
    total += ms;
  }
  if (!files.size) throw new Error("No timed assertions in Vitest report.");
  const lines = [`Summed assertion time: ${total.toFixed(2)} ms (not wall time)`];
  function rank(label, rows) {
    lines.push(`${label}:`);
    for (const [name, ms] of [...rows].sort((a, b) => b[1] - a[1]).slice(0, top)) {
      const percent = total ? (100 * ms) / total : 0;
      lines.push(`  ${ms.toFixed(2).padStart(10)} ms  ${percent.toFixed(1).padStart(5)}%  ${name}`);
    }
  }
  rank("Packages", packages);
  rank("Files", files);
  return lines.join("\n");
}

/** Parse profiler options without forwarding arbitrary flags to the test runner. */
export function profileOptions(args) {
  const { values, positionals: filters } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      report: { type: "string" },
      top: { type: "string" },
      runs: { type: "string" },
      workers: { type: "string" },
      compare: { type: "string" },
      processes: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) return { help: true };
  if (values.report !== undefined || values.top !== undefined) {
    const top = Number(values.top ?? 20);
    if (
      !values.report ||
      !Number.isSafeInteger(top) ||
      top < 1 ||
      filters.length ||
      Object.keys(values).some((key) => key !== "report" && key !== "top")
    )
      throw new Error(usage);
    return { report: values.report, top };
  }
  const runs = Number(values.runs ?? 3);
  const workers = Number(values.workers ?? 1);
  if (
    ![runs, workers].every((n) => Number.isSafeInteger(n) && n > 0) ||
    (values.compare !== undefined && values.compare !== "main") ||
    filters.some((f) => f.startsWith("-"))
  )
    throw new Error(usage);
  return { runs, workers, filters, compare: values.compare, processes: values.processes };
}

function main() {
  const options = profileOptions(process.argv.slice(2));
  if (options.help) return console.log(usage);
  if (options.report) {
    const report = JSON.parse(readFileSync(options.report, "utf8"));
    return console.log(formatReport(report, options.top));
  }
  const { runs, workers, filters } = options;
  const before = options.compare && checkout(mainCheckout(), true);
  const after = checkout(process.cwd());
  const targets = before ? [before, after] : [after];
  for (let i = 0; i < runs; i++) {
    console.log(`Run ${i + 1}/${runs}, worker budget ${workers}`);
    for (const target of targets) {
      target.check();
      target.runs.push(sample(target.cwd, filters, options));
    }
    // Balance which checkout gets the first run in each pair.
    targets.reverse();
  }
  for (const target of targets) target.check();
  const baseline = before && profile(before, options);
  const current = profile(after, options);
  display(current, baseline);
  mkdirSync(".scratch", { recursive: true });
  const dir = mkdtempSync(join(process.cwd(), ".scratch/test-profile-"));
  if (baseline) writeFileSync(join(dir, "main.json"), JSON.stringify(baseline));
  writeFileSync(join(dir, "current.json"), JSON.stringify(current));
  console.log(`Profiles: ${dir}`);
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
