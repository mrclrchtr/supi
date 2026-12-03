#!/usr/bin/env node
/**
 * Land the current worktree branch on `main`: rebase onto local `main`, run the given
 * check command on the rebased commits, then fast-forward `main` in the worktree that has
 * it checked out. Every step must pass, so `main` only receives checked commits.
 *
 * It lists the commits it will land first. With `--expect <n>`, it stops unless exactly n
 * commits are ahead of `main`, so unrelated work on the branch never lands by accident.
 * With `--each "<command>"`, the rebase runs that shell command after each commit, so every
 * landed commit passes a fast check, not only the last one.
 *
 * The check runs as a shell command when it is a single argument (`-- "a && b"`), as with
 * `--each`; several arguments run as one program with its arguments, without a shell.
 *
 * A failed rebase (a conflict or a failed `--each` command) is aborted, so the branch is
 * left as it was; the error names the conflicting files or the failing commit.
 *
 * Usage: node scripts/land.mjs [--expect <n>] [--each "<command>"] -- <check command...>
 * Example: node scripts/land.mjs --expect 2 --each "pnpm typecheck:ai" -- pnpm verify:ai
 * Example: node scripts/land.mjs --expect 1 -- "pnpm typecheck:ai && pnpm test:ai"
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const MAIN = "main";

/** Run git and return trimmed stdout; throw with stderr on failure. */
function git(args, options = {}) {
  const result = spawnSync("git", args, { encoding: "utf8", ...options });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed:\n${(result.stderr || result.stdout).trim()}`);
  }
  return result.stdout.trim();
}

const USAGE =
  'Usage: node scripts/land.mjs [--expect <n>] [--each "<command>"] -- <check command...>';

function parseArgs(argv) {
  const separator = argv.indexOf("--");
  const check = separator === -1 ? [] : argv.slice(separator + 1);
  const options = separator === -1 ? argv : argv.slice(0, separator);
  if (check.length === 0) throw new Error(USAGE);
  let expect;
  let each;
  for (let index = 0; index < options.length; index += 2) {
    const [name, value] = [options[index], options[index + 1]];
    if (name === "--expect" && expect === undefined && /^[1-9]\d*$/.test(value ?? "")) {
      expect = Number(value);
    } else if (name === "--each" && each === undefined && value?.trim()) {
      each = value;
    } else {
      throw new Error(USAGE);
    }
  }
  return { check, expect, each };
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

/** Whether a rebase is stopped in this worktree. */
function rebaseInProgress() {
  return ["rebase-merge", "rebase-apply"].some((name) =>
    existsSync(git(["rev-parse", "--git-path", name])),
  );
}

/** Rebase onto `main`; on failure abort the rebase and throw what stopped it. */
function rebase(each) {
  const args = ["rebase", MAIN, ...(each ? ["--exec", each] : [])];
  const result = spawnSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.status === 0) return;
  const output = `${result.stdout}\n${result.stderr}`.trim();
  if (!rebaseInProgress()) throw new Error(`git ${args.join(" ")} failed:\n${output}`);
  const conflicts = git(["diff", "--name-only", "--diff-filter=U"]);
  const stoppedAt = git(["log", "-1", "--format=%h %s"]);
  git(["rebase", "--abort"]);
  const cause = conflicts
    ? `conflicts in:\n${conflicts.replace(/^/gm, "  ")}\nRebase onto ${MAIN} by hand, resolve them, and run land again.`
    : `\`${each}\` failed after ${stoppedAt}:\n${output.split("\n").slice(-40).join("\n")}`;
  throw new Error(
    `Rebase onto ${MAIN} aborted; ${MAIN} and this branch unchanged. Cause: ${cause}`,
  );
}

function land(argv) {
  const { check, expect, each } = parseArgs(argv);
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

  console.log(
    `→ rebase ${branch} onto ${MAIN}${each ? `, running \`${each}\` after each commit` : ""}`,
  );
  rebase(each);
  const head = git(["rev-parse", "HEAD"]);

  console.log(`→ check: ${check.join(" ")}`);
  const result =
    check.length === 1
      ? spawnSync(check[0], { stdio: "inherit", shell: true })
      : spawnSync(check[0], check.slice(1), { stdio: "inherit" });
  if (result.error) {
    throw new Error(`Check could not start: ${result.error.message}; ${MAIN} unchanged.`);
  }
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
