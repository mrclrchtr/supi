// Fixture of the tool fallback benchmark: a public repository at a pinned commit.
// The commit is fetched once into a cache; each run gets its own copy with a one-commit history,
// so file sizes are real and the agent finds no later commit to read a solution from.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * @typedef {object} Fixture
 * @property {string} url Git URL of the public repository.
 * @property {string} commit Full commit SHA; a branch or tag would change under the tasks.
 * @property {string[]} exclude Paths left out: agent instructions, and files no task needs.
 */

/** @type {Fixture} */
export const FIXTURE = {
  url: "https://github.com/yargs/yargs.git",
  // main on 2026-11-17.
  // biome-ignore lint/security/noSecrets: commit SHA, not a secret
  commit: "9588a764365c0fd9a6b5dd2f76f2e1be805c5426",
  exclude: ["AI_POLICY.md", "package-lock.json", "yargs-logo.png"],
};

/** Tag of the fixture's only commit; changes of a run are measured against it. */
export const BASE_REF = "bench-base";

/** Default cache directory for fetched fixtures. */
export function defaultCacheDir() {
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "supi-tool-fallback-bench");
}

/** Run git without the user's hooks, signing, or identity. */
export function git(cwd, ...args) {
  const isolated = [
    ...["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"],
    ...["-c", "user.name=bench", "-c", "user.email=bench@localhost", "-c", "core.quotePath=false"],
  ];
  return execFileSync("git", [...isolated, ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Turn a directory of files into a repository whose only commit carries `BASE_REF`. */
export function commitBase(dir) {
  git(dir, "init", "--quiet", "--initial-branch=main");
  git(dir, "add", "--all", "--force");
  git(dir, "commit", "--quiet", "--message", "Fixture");
  git(dir, "tag", BASE_REF);
}

/**
 * Fetch the fixture into the cache unless it is there, and return its template directory.
 * The template is complete once it exists: it is built next to its final path and renamed.
 */
export function prepareTemplate(fixture = FIXTURE, cacheDir = defaultCacheDir()) {
  const template = join(cacheDir, fixture.commit);
  if (existsSync(template)) return template;
  const building = `${template}.building-${process.pid}`;
  const source = `${template}.source-${process.pid}`;
  try {
    mkdirSync(source, { recursive: true });
    mkdirSync(building, { recursive: true });
    git(source, "init", "--quiet", "--bare");
    git(source, "fetch", "--quiet", "--depth", "1", fixture.url, fixture.commit);
    const excluded = fixture.exclude.map((path) => `:(exclude)${path}`);
    const archive = execFileSync("git", ["archive", fixture.commit, "--", ".", ...excluded], {
      cwd: source,
      maxBuffer: 1024 * 1024 * 1024,
    });
    execFileSync("tar", ["-x", "-C", building], { input: archive });
    commitBase(building);
    renameSync(building, template);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(building, { recursive: true, force: true });
  }
  return template;
}

/**
 * Copy the template, history included, into a fresh run directory. A task's `setup` adds its
 * material to the base commit, so the files count as part of the repository, not as changes.
 * @param {((dir: string) => void) | undefined} [setup]
 */
export function createFixture(dir, template, setup) {
  cpSync(template, dir, { recursive: true });
  if (!setup) return;
  setup(dir);
  git(dir, "add", "--all", "--force");
  git(dir, "commit", "--quiet", "--amend", "--no-edit");
  git(dir, "tag", "--force", BASE_REF);
}

/** Files of the fixture's base commit. */
export function baseFiles(dir) {
  return git(dir, "ls-tree", "-r", "--name-only", BASE_REF).split("\n").filter(Boolean);
}
