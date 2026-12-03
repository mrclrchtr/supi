#!/usr/bin/env node
/**
 * Print the failure excerpts of a GitHub Actions run's failed jobs.
 *
 * Usage: node scripts/ci-failed-log.mjs <run-id> [--attempt N]
 *
 * `gh run view --log-failed` streams the whole run log and often aborts with a
 * stream error; `gh api .../logs` refuses ANSI output without
 * `--allow-escape-sequences`. This script reads one job log at a time through the
 * API, retries transient GitHub errors, strips timestamps and ANSI codes, and
 * prints the Vitest failure section or the lines around each error marker.
 * Each failed job also shows its runner-load average when the job sampled one,
 * and the local commits since the run that changed each failing test file, so a
 * failure that a later commit already fixed is recognizable.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_EXCERPT_LINES = 150;
const ERROR_MARKER = /##\[error\]|AssertionError|^\s*FAIL\s|^\s*×|Error: |^npm error code /;

function gh(args, { retries = 3 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return execFileSync("gh", args, {
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      const detail = String(error.stderr || error.message);
      const transient = /HTTP 5\d\d|stream error|timeout|ECONNRESET/i.test(detail);
      if (!transient || attempt >= retries)
        throw new Error(`gh ${args.join(" ")}: ${detail.trim()}`, { cause: error });
      execFileSync("sleep", [String(attempt * 5)]);
    }
  }
}

function ghJson(path) {
  return JSON.parse(gh(["api", path]));
}

function clean(log) {
  return log
    .replaceAll(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g"), "")
    .split("\n")
    .map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "").trimEnd());
}

/** Vitest's failure section when present; otherwise context windows around error markers. */
function excerpt(lines) {
  const start = lines.findIndex((line) => /⎯+ Failed Tests? \d+ ⎯+/.test(line));
  if (start >= 0) {
    const summary = lines.findIndex((line, index) => index > start && /^\s*Tests\s+\d/.test(line));
    return lines.slice(start, summary >= 0 ? summary + 1 : undefined);
  }
  const keep = new Set();
  lines.forEach((line, index) => {
    if (!ERROR_MARKER.test(line)) return;
    for (let i = Math.max(0, index - 5); i <= Math.min(lines.length - 1, index + 10); i++)
      keep.add(i);
  });
  const result = [];
  let previous = -2;
  for (const index of [...keep].sort((a, b) => a - b)) {
    if (index !== previous + 1 && result.length > 0) result.push("…");
    result.push(lines[index]);
    previous = index;
  }
  return result;
}

const TEST_FILE = /[\w./@-]+\.(?:test|acceptance|spec)\.[cm]?[jt]sx?/;

/** Test files named in Vitest `FAIL` lines, as printed (repository- or package-relative). */
export function failedTestFiles(lines) {
  const files = new Set();
  for (const line of lines) {
    if (!/^\s*FAIL\s/.test(line)) continue;
    const file = line.match(TEST_FILE)?.[0];
    if (file) files.add(file);
  }
  return [...files];
}

/** The summary line of `scripts/language-baseline/runner-load.mjs summarize`, if the job printed one. */
export function runnerLoadSummary(lines) {
  return lines.find((line) => /^Average [\d.]+ of \d+ cores busy/.test(line));
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Resolve a printed test path, which a package-rooted Vitest config prints package-relative. */
function repositoryPath(file) {
  if (existsSync(resolve(file))) return file;
  const matches = git(["ls-files"])
    .split("\n")
    .filter((path) => path.endsWith(`/${file}`));
  return matches.length === 1 ? matches[0] : undefined;
}

function printChangesSince(headSha, files) {
  if (files.length === 0) return;
  try {
    git(["cat-file", "-e", `${headSha}^{commit}`]);
  } catch {
    console.log(`Changes since run commit ${headSha.slice(0, 8)}: unknown; fetch it first.`);
    return;
  }
  console.log(`Local commits since run commit ${headSha.slice(0, 8)} that change a failing file:`);
  for (const file of files) {
    const path = repositoryPath(file);
    const commits = path ? git(["log", "--oneline", `${headSha}..HEAD`, "--", path]) : "";
    const detail = path ? commits.split("\n").join("; ") || "none" : "path not found";
    console.log(`  ${path ?? file}: ${detail}`);
  }
}

function main() {
  const [runId, ...rest] = process.argv.slice(2);
  if (!runId || !/^\d+$/.test(runId)) {
    console.error("Usage: node scripts/ci-failed-log.mjs <run-id> [--attempt N]");
    process.exit(2);
  }
  const attemptFlag = rest.indexOf("--attempt");
  const repo =
    process.env.GITHUB_REPOSITORY ||
    gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]).trim();
  const run = ghJson(`repos/${repo}/actions/runs/${runId}`);
  const attempt = attemptFlag >= 0 ? rest[attemptFlag + 1] : run.run_attempt;
  console.log(
    `Run ${runId} attempt ${attempt}: ${run.status} ${run.conclusion ?? ""} (${run.html_url})`,
  );
  if (attemptFlag < 0 && run.run_attempt > 1) {
    const earlier = run.run_attempt === 2 ? "1" : `1-${run.run_attempt - 1}`;
    console.log(`Earlier attempts: ${earlier}; select one with --attempt N.`);
  }

  const { jobs } = ghJson(
    `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
  );
  const failed = jobs.filter((job) => job.conclusion === "failure");
  if (failed.length === 0) {
    console.log("No failed jobs.");
    return;
  }
  for (const job of failed) printJob(repo, job, run.head_sha);
}

function printJob(repo, job, headSha) {
  const steps = (job.steps ?? [])
    .filter((step) => step.conclusion === "failure")
    .map((s) => s.name);
  console.log(`\n## ${job.name} (job ${job.id})`);
  if (steps.length > 0) console.log(`Failed steps: ${steps.join("; ")}`);
  let log;
  try {
    log = gh(["api", "--allow-escape-sequences", `repos/${repo}/actions/jobs/${job.id}/logs`]);
  } catch (error) {
    console.log(`Log unavailable: ${error.message}`);
    return;
  }
  const cleaned = clean(log);
  const lines = excerpt(cleaned);
  if (lines.length === 0) {
    console.log("No error markers found; inspect the failed steps above.");
  } else {
    console.log(lines.slice(0, MAX_EXCERPT_LINES).join("\n"));
    if (lines.length > MAX_EXCERPT_LINES) {
      console.log(`… ${lines.length - MAX_EXCERPT_LINES} more lines omitted`);
    }
  }
  const load = runnerLoadSummary(cleaned);
  if (load) console.log(`Runner load: ${load}`);
  printChangesSince(headSha, failedTestFiles(lines));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
