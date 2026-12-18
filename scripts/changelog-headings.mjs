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

/** All version headings in file order, including stacked pending sections. */
export function versionHeadings(changelog) {
  return Array.from(
    changelog.matchAll(/^## (?:\[(\d+\.\d+\.\d+)\]|(\d+\.\d+\.\d+))[ \t]*\r?$/gm),
    (match) => match[1] ?? match[2],
  );
}

/** The first version heading of a changelog, or undefined. */
export function topHeading(changelog) {
  return versionHeadings(changelog)[0];
}

/** Whether a commit message marks a breaking change (`type!:` header or `BREAKING CHANGE` footer). */
export function isBreaking(message) {
  const [header = ""] = message.split("\n");
  return /^\w+(?:\([^)]*\))?!:/.test(header) || /^BREAKING[ -]CHANGE:/m.test(message);
}

/** Whether a commit message is a feature (`feat` type), which raises the next release to a minor version. */
export function isFeature(message) {
  return /^feat(?:\([^)]*\))?!?:/.test(message.split("\n")[0] ?? "");
}

/** The version a `major`, `minor`, or `patch` bump of `released` gives. */
function bumped(released, bump) {
  const [major, minor, patch] = released.split(".").map(Number);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * Return an error message when the unreleased top headings do not share the version the next
 * release gets; otherwise null.
 *
 * A breaking commit requires the next major version. Otherwise differing headings are an error,
 * and the message names the highest of them and this commit's own bump as the target.
 *
 * @param {string} released Version in the root `package.json`.
 * @param {Record<string, string | undefined>} tops Top heading per changelog path.
 * @param {"major" | "minor" | "patch"} bump Release bump of the commit being created.
 */
export function changelogHeadingError(released, tops, bump) {
  const unreleased = Object.entries(tops).filter(([, top]) => top && newer(top, released));
  const versions = [...new Set(unreleased.map(([, top]) => top))];
  if (bump !== "major" && versions.length <= 1) return null;
  const required =
    bump === "major"
      ? bumped(released, "major")
      : [...versions, bumped(released, bump)].reduce((a, b) => (newer(b, a) ? b : a));
  const wrong = unreleased.filter(([, top]) => top !== required);
  if (wrong.length === 0) return null;
  const list = wrong.map(([path, top]) => `  ${path}: ${top}`).join("\n");
  return bump === "major"
    ? `This breaking commit makes the next release ${required}. Rename these unreleased headings to ## [${required}]:\n${list}`
    : `Unreleased package changelog notes must share one version heading. Rename these to ## [${required}], the highest heading or this commit's ${bump} bump (\`pnpm exec git-cliff --bumped-version\` shows the bump of the earlier commits):\n${list}`;
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

/** CI creates tags after the push, so a missing local tag alone cannot prove a pending release. */
function pendingRelease(version) {
  const tag = `v${version}`;
  if (git(["tag", "--list", tag])) return false;
  const subject = `chore: release ${version}`;
  const subjects = git(["log", "--first-parent", "--format=%s", "--grep=^chore: release "]);
  return subjects.split("\n").includes(subject) && !hasRemoteTag([tag]);
}

function remoteTagFailure({ code, stderr = "" }) {
  if (/permission denied \(publickey/i.test(stderr)) {
    return { hint: "SSH authentication failed. Check your SSH agent and repository access." };
  }
  if (
    /authentication failed|could not read (username|password)|terminal prompts disabled|error: (401|403)\b/i.test(
      stderr,
    )
  ) {
    return { hint: "Check Git credentials and repository access for non-interactive commands." };
  }
  if (code === "ETIMEDOUT" || /timed out/i.test(stderr)) {
    return { hint: "The connection timed out. Check network connectivity and retry.", retry: true };
  }
  if (
    /could not resolve|failed to connect|connection (refused|reset|closed)|network is unreachable|temporary failure in name resolution|remote end hung up|curl (52|55|56|92)\b|error: 5\d\d\b/i.test(
      stderr,
    )
  ) {
    return { hint: "Check the network connection, DNS and proxy settings.", retry: true };
  }
  if (/does not appear to be a git repository|repository .*not found/i.test(stderr)) {
    return { hint: "Check the origin URL and repository access." };
  }
  return { hint: "Run git ls-remote --refs --tags origin to diagnose the Git failure." };
}

/** Return actionable hints without echoing Git stderr, which can contain credentials. */
export function remoteTagFailureHint(failure) {
  return remoteTagFailure(failure).hint;
}

/** Retry a transient lookup once. An unknown tag state must block preparation and hooks. */
export function hasRemoteTag(tags) {
  const args = [
    "ls-remote",
    "--refs",
    "--tags",
    "origin",
    ...tags.map((tag) => `refs/tags/${tag}`),
  ];
  for (let attempt = 1; ; attempt++) {
    try {
      return Boolean(
        execFileSync("git", args, {
          encoding: "utf8",
          timeout: 10000,
          stdio: "pipe",
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
        }).trim(),
      );
    } catch (cause) {
      const { hint, retry } = remoteTagFailure(cause);
      if (attempt === 1 && retry) continue;
      throw new Error(
        `Cannot verify ${tags.join(", ")} on origin${attempt === 2 ? " after one retry" : ""}. ${hint}`,
        { cause },
      );
    }
  }
}

function main(args) {
  if (args[0] !== "--edit" || !args[1]) {
    throw new Error("Usage: changelog-headings.mjs --edit <commit-msg-file>");
  }
  const message = readFileSync(args[1], "utf8");
  if (/^chore: release \d+\.\d+\.\d+$/.test(message.split("\n")[0].trim())) return;
  const released = JSON.parse(git(["show", ":package.json"])).version;
  const { tops, future } = stagedHeadings(released);
  if (future.length && pendingRelease(released)) {
    throw new Error(
      `Release ${released} is still untagged. Wait for running CI. If the release failed, merge these notes into ## [${released}] and re-prepare it:\n${future.join("\n")}`,
    );
  }
  const bump = isBreaking(message) ? "major" : isFeature(message) ? "minor" : "patch";
  const error = changelogHeadingError(released, tops, bump);
  if (error) throw new Error(error);
}

function stagedHeadings(released) {
  const tops = {};
  const future = [];
  for (const path of git(["ls-files", ":(glob)packages/*/CHANGELOG.md"]).split("\n")) {
    if (!path) continue;
    const versions = versionHeadings(git(["show", `:${path}`]));
    tops[path] = versions[0];
    for (const version of versions) {
      if (newer(version, released)) future.push(`${path}: ${version}`);
    }
  }
  return { tops, future };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
