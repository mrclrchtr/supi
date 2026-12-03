#!/usr/bin/env node
/**
 * Require a release-note commit type for commits that add package changelog notes.
 *
 * The root changelog is drafted from `feat`, `fix`, `perf`, and `revert` commits only, so a
 * `refactor` or `docs` commit that adds a package changelog bullet ships a user-visible change
 * the SuPi Release Notes never mention. Edits that do not add bullets in net pass, and so do
 * `docs(changelog)` corrections and Release Commits.
 *
 * Usage:
 *   node scripts/changelog-commit-type.mjs --edit <commit-msg-file>   # staged changes (hook)
 *   node scripts/changelog-commit-type.mjs --from <sha> --to <sha>    # every commit in a range
 *   node scripts/changelog-commit-type.mjs --last                     # HEAD
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const CHANGELOGS = ":(glob)packages/*/CHANGELOG.md";
const NOTE_TYPES = ["feat", "fix", "perf", "revert"];

/** Net number of top-level bullets a unified diff adds. */
export function addedBullets(diff) {
  let count = 0;
  for (const line of diff.split("\n")) {
    if (/^\+[-*] /.test(line)) count++;
    else if (/^-[-*] /.test(line)) count--;
  }
  return count;
}

/**
 * Return an error message when a commit with `header` and changelog `diff` adds package notes
 * under a type the root changelog drops; otherwise null.
 */
export function changelogCommitTypeError(header, diff) {
  if (/^(Merge |fixup! |squash! |amend! )/.test(header)) return null;
  if (/^chore: release \d+\.\d+\.\d+$/.test(header)) return null;
  const match = /^(\w+)(?:\(([^)]*)\))?!?:/.exec(header);
  if (!match || NOTE_TYPES.includes(match[1])) return null;
  if (match[1] === "docs" && match[2] === "changelog") return null;
  if (addedBullets(diff) <= 0) return null;
  return (
    `"${header}" adds package changelog notes, but the root changelog includes only ` +
    `${NOTE_TYPES.join(", ")} commits. Use one of those types for a user-visible change, ` +
    `or docs(changelog) for a correction of existing notes.`
  );
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function commitsToCheck(args) {
  if (args[0] === "--last") return ["HEAD"];
  const from = args[args.indexOf("--from") + 1];
  const to = args[args.indexOf("--to") + 1];
  if (!args.includes("--from") || !args.includes("--to") || !from || !to) {
    throw new Error(
      "Usage: changelog-commit-type.mjs --edit <file> | --from <sha> --to <sha> | --last",
    );
  }
  return git(["rev-list", "--no-merges", "--reverse", `${from}..${to}`])
    .split("\n")
    .filter(Boolean);
}

function main(args) {
  const errors = [];
  if (args[0] === "--edit") {
    const header = readFileSync(args[1], "utf8").split("\n")[0].trim();
    const error = changelogCommitTypeError(header, git(["diff", "--cached", "--", CHANGELOGS]));
    if (error) errors.push(error);
  } else {
    for (const sha of commitsToCheck(args)) {
      const header = git(["log", "-1", "--format=%s", sha]).trim();
      const error = changelogCommitTypeError(
        header,
        git(["show", "--format=", sha, "--", CHANGELOGS]),
      );
      if (error) errors.push(`${sha.slice(0, 8)}: ${error}`);
    }
  }
  for (const error of errors) console.error(error);
  if (errors.length > 0) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
