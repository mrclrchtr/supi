// Outcome of one benchmark run: the files it changed against the changes of the task's reference
// solution. Deterministic and independent of the tools used, so a replacement that matched too
// much, too little, or nothing fails the task.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASE_REF, baseFiles, createFixture, git } from "./fixture.mjs";

const lines = (text) => text.split("\n").filter(Boolean);

/**
 * Files that differ from the base commit, with their content; `null` marks a deleted file.
 * Commits and staged changes of the run count too, and so do untracked and ignored files.
 * @returns {Map<string, string | null>}
 */
export function changesOf(dir) {
  const paths = new Set([
    ...lines(git(dir, "diff", "--name-only", "--no-renames", BASE_REF)),
    ...lines(git(dir, "ls-files", "--others")),
  ]);
  const content = (path) =>
    existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8") : null;
  return new Map(
    [...paths].sort((a, b) => a.localeCompare(b)).map((path) => [path, content(path)]),
  );
}

/** Changes of the task's reference solution, applied to a copy of the template. */
export function expectedChanges(task, template) {
  // A read-only task without setup has no reference edits to apply or validate.
  if (!task.setup && !task.solve) return new Map();
  const dir = mkdtempSync(join(tmpdir(), "tool-fallback-bench-expected-"));
  try {
    createFixture(dir, template, task.setup);
    task.solve?.(dir);
    return changesOf(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Compare a run with the reference solution.
 * `problems` lists every difference in files of the base commit and in files the reference
 * creates. `strayFiles` are other new files, such as a helper script the agent left behind; they
 * are reported and do not fail the task.
 * @param {string} dir Repository of the run.
 * @param {Map<string, string | null>} expected From `expectedChanges`.
 * @param {string[]} [files] Base files of this run, shared with session analysis.
 */
export function compareWithExpected(dir, expected, files = baseFiles(dir)) {
  const actual = changesOf(dir);
  const base = new Set(files);
  const judged = (path) => base.has(path) || expected.has(path);
  const problems = [];
  for (const [path, content] of expected) {
    if (!actual.has(path)) problems.push(`not changed: ${path}`);
    else if (actual.get(path) !== content) problems.push(`differs from the reference: ${path}`);
  }
  for (const path of actual.keys()) {
    if (judged(path) && !expected.has(path)) problems.push(`changed unexpectedly: ${path}`);
  }
  return {
    changedFiles: [...actual.keys()],
    strayFiles: [...actual.keys()].filter((path) => !judged(path)),
    problems,
  };
}
