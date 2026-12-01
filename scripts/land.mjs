#!/usr/bin/env node
/**
 * Land the current worktree branch on `main`: rebase onto local `main`, run the given
 * check command on the rebased commits, then fast-forward `main` in the worktree that has
 * it checked out. Every step must pass, so `main` only receives checked commits.
 *
 * It lists the commits it will land first. With `--expect <n>`, it stops unless exactly n
 * commits are ahead of `main`, so unrelated work on the branch never lands by accident.
 *
 * Usage: node scripts/land.mjs [--expect <n>] -- <check command...>
 * Example: node scripts/land.mjs --expect 1 -- pnpm test:ai
 */
import { spawnSync } from "node:child_process";

const MAIN = "main";

/** Run git and return trimmed stdout; throw with stderr on failure. */
function git(args, options = {}) {
  const result = spawnSync("git", args, { encoding: "utf8", ...options });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed:\n${(result.stderr || result.stdout).trim()}`);
  }
  return result.stdout.trim();
}

const USAGE = "Usage: node scripts/land.mjs [--expect <n>] -- <check command...>";

function parseArgs(argv) {
  const separator = argv.indexOf("--");
  const check = separator === -1 ? [] : argv.slice(separator + 1);
  const options = separator === -1 ? argv : argv.slice(0, separator);
  if (check.length === 0) throw new Error(USAGE);
  if (options.length === 0) return { check, expect: undefined };
  const expect = Number(options[1]);
  if (
    options.length !== 2 ||
    options[0] !== "--expect" ||
    !Number.isInteger(expect) ||
    expect < 1
  ) {
    throw new Error(USAGE);
  }
  return { check, expect };
}

/** Path of the worktree that has `main` checked out. */
function mainWorktree() {
  let path;
  for (const line of git(["worktree", "list", "--porcelain"]).split("\n")) {
    if (line.startsWith("worktree ")) path = line.slice("worktree ".length);
    if (line === `branch refs/heads/${MAIN}`) return path;
  }
  throw new Error(`No worktree has ${MAIN} checked out.`);
}

function assertClean(cwd, label) {
  if (git(["status", "--porcelain", "--untracked-files=no"], { cwd })) {
    throw new Error(`${label} has uncommitted changes; commit or set them aside first.`);
  }
}

function land(argv) {
  const { check, expect } = parseArgs(argv);
  const branch = git(["branch", "--show-current"]);
  if (!branch || branch === MAIN) {
    throw new Error(`Run land from a worktree branch other than ${MAIN}.`);
  }
  const target = mainWorktree();
  assertClean(undefined, "This worktree");

  const commits = git(["log", "--oneline", "--reverse", `${MAIN}..HEAD`]);
  const count = commits ? commits.split("\n").length : 0;
  if (count === 0) throw new Error(`${branch} has no commits ahead of ${MAIN}.`);
  console.log(`→ land ${count} commit${count === 1 ? "" : "s"}:\n${commits.replace(/^/gm, "  ")}`);
  if (expect !== undefined && count !== expect) {
    throw new Error(
      `Expected ${expect} commit${expect === 1 ? "" : "s"}, found ${count}; ${MAIN} unchanged.`,
    );
  }

  console.log(`→ rebase ${branch} onto ${MAIN}`);
  git(["rebase", MAIN], { stdio: ["ignore", "pipe", "pipe"] });
  const head = git(["rev-parse", "HEAD"]);

  console.log(`→ check: ${check.join(" ")}`);
  const result = spawnSync(check[0], check.slice(1), { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`Check failed (exit ${result.status ?? result.signal}); ${MAIN} unchanged.`);
  }

  if (git(["rev-parse", "HEAD"]) !== head) {
    throw new Error(`HEAD moved during the check; ${MAIN} unchanged. Run land again.`);
  }
  assertClean(undefined, "This worktree");

  console.log(`→ fast-forward ${MAIN} in ${target}`);
  git(["-C", target, "merge", "--ff-only", branch], { stdio: ["ignore", "pipe", "pipe"] });
  console.log(`✓ ${MAIN} is at ${git(["rev-parse", "--short", MAIN])}`);
}

try {
  land(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
