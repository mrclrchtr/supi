#!/usr/bin/env node
/**
 * Require one shared version heading for unreleased package changelog notes.
 *
 * All packages share one release version, so notes prepared for the next release must share
 * one heading. A breaking commit raises the next release to the next major version; notes that
 * other packages already prepared under a minor or patch heading would then ship under a
 * version that never exists. The commit-msg hook reports this before the commit instead of at
 * the next full test run.
 *
 * Usage:
 *   node scripts/changelog-headings.mjs --edit <commit-msg-file>   # staged changes (hook)
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

function newer(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return false;
}

/** The first version heading of a changelog, or undefined. */
export function topHeading(changelog) {
  return /^## \[?(\d+\.\d+\.\d+)\]?$/m.exec(changelog)?.[1];
}

/** Whether a commit message marks a breaking change (`type!:` header or `BREAKING CHANGE` footer). */
export function isBreaking(message) {
  const [header = ""] = message.split("\n");
  return /^\w+(?:\([^)]*\))?!:/.test(header) || /^BREAKING[ -]CHANGE:/m.test(message);
}

/**
 * Return an error message when the unreleased top headings do not share the version the next
 * release gets; otherwise null.
 *
 * @param {string} released Version in the root `package.json`.
 * @param {Record<string, string | undefined>} tops Top heading per changelog path.
 * @param {boolean} breaking Whether the commit being created is breaking.
 */
export function changelogHeadingError(released, tops, breaking) {
  const unreleased = Object.entries(tops).filter(([, top]) => top && newer(top, released));
  const versions = [...new Set(unreleased.map(([, top]) => top))];
  const required = breaking ? `${Number(released.split(".")[0]) + 1}.0.0` : undefined;
  const wrong = required
    ? unreleased.filter(([, top]) => top !== required)
    : versions.length > 1
      ? unreleased
      : [];
  if (wrong.length === 0) return null;
  const list = wrong.map(([path, top]) => `  ${path}: ${top}`).join("\n");
  return required
    ? `This breaking commit makes the next release ${required}. Rename these unreleased headings to ## [${required}]:\n${list}`
    : `Unreleased package changelog notes must share one version heading:\n${list}`;
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function main(args) {
  if (args[0] !== "--edit" || !args[1]) {
    throw new Error("Usage: changelog-headings.mjs --edit <commit-msg-file>");
  }
  const message = readFileSync(args[1], "utf8");
  if (/^chore: release \d+\.\d+\.\d+$/.test(message.split("\n")[0].trim())) return;
  const released = JSON.parse(git(["show", ":package.json"])).version;
  const tops = {};
  for (const path of git(["ls-files", ":(glob)packages/*/CHANGELOG.md"]).split("\n")) {
    if (path) tops[path] = topHeading(git(["show", `:${path}`]));
  }
  const error = changelogHeadingError(released, tops, isBreaking(message));
  if (error) {
    console.error(error);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
