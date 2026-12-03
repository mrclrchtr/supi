import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

const script = fileURLToPath(new URL("../land.mjs", import.meta.url));
const directories = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

/** A repository with `main` checked out and a linked worktree on `feature`, one commit ahead. */
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "land-")));
  directories.push(root);
  const main = join(root, "main");
  const feature = join(root, "feature");
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    LC_ALL: "C",
  };
  const git = (cwd, ...args) => {
    const result = spawnSync("git", args, { cwd, env, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
  };
  const commit = (cwd, file, content) => {
    writeFileSync(join(cwd, file), content);
    git(cwd, "add", file);
    git(cwd, "commit", "-q", "-m", `change ${file}`);
  };
  git(root, "init", "-q", "-b", "main", main);
  git(main, "config", "user.name", "Land test");
  git(main, "config", "user.email", "land@example.invalid");
  commit(main, "a.txt", "base\n");
  git(main, "worktree", "add", "-q", "-b", "feature", feature);
  commit(feature, "a.txt", "feature\n");
  const land = (...args) =>
    spawnSync(process.execPath, [script, ...args], { cwd: feature, env, encoding: "utf8" });
  return { main, feature, git, commit, land };
}

it("aborts a conflicting rebase, names the files, and leaves both branches unchanged", () => {
  const { main, feature, git, commit, land } = fixture();
  commit(main, "a.txt", "main\n");
  const before = git(feature, "rev-parse", "HEAD");

  const result = land("--", "true");

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Rebase onto main aborted");
  expect(result.stderr).toContain("conflicts in:\n  a.txt");
  expect(git(feature, "rev-parse", "HEAD")).toBe(before);
  expect(git(feature, "status", "--porcelain")).toBe("");
});

it("runs --each after every commit and stops at the first commit that fails it", () => {
  const { main, feature, git, commit, land } = fixture();
  commit(feature, "bad.txt", "bad\n");
  commit(feature, "c.txt", "c\n");
  const mainBefore = git(main, "rev-parse", "HEAD");

  const failed = land("--each", "test ! -f bad.txt", "--", "true");

  expect(failed.status).toBe(1);
  expect(failed.stderr).toContain("`test ! -f bad.txt` failed after");
  expect(failed.stderr).toContain("change bad.txt");
  expect(git(main, "rev-parse", "HEAD")).toBe(mainBefore);
  expect(git(feature, "status", "--porcelain")).toBe("");

  const landed = land("--expect", "3", "--each", "test -f a.txt", "--", "true");

  expect(landed.status, landed.stderr).toBe(0);
  expect(git(main, "rev-parse", "HEAD")).toBe(git(feature, "rev-parse", "HEAD"));
});

it("runs a single-argument check through the shell and reports a check that cannot start", () => {
  const { main, feature, git, land } = fixture();
  const mainBefore = git(main, "rev-parse", "HEAD");

  const missing = land("--", "land-test-missing-command", "arg");

  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain("Check could not start");
  expect(missing.stderr).toContain("land-test-missing-command");
  expect(git(main, "rev-parse", "HEAD")).toBe(mainBefore);

  const failed = land("--", "true && false");

  expect(failed.status).toBe(1);
  expect(failed.stderr).toContain("Check failed (exit 1)");
  expect(git(main, "rev-parse", "HEAD")).toBe(mainBefore);

  const landed = land("--", "test -f a.txt && true");

  expect(landed.status, landed.stderr).toBe(0);
  expect(git(main, "rev-parse", "HEAD")).toBe(git(feature, "rev-parse", "HEAD"));
});
