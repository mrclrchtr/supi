import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { validatePackageChangelog } from "./package-changelog.mjs";
import { latestTag } from "./release-prepare.mjs";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

// Check the worktree, not the index: after an automatic rebase the index is already clean.
const version = latestTag();
if (!version) {
  console.error("No stable release tag reachable from HEAD. Fetch the release history and tags.");
  process.exit(1);
}
const tag = `refs/tags/v${version}`;
const changes = git(
  "diff",
  "--no-renames",
  "--name-status",
  "-z",
  tag,
  "--",
  ":(glob)packages/*/CHANGELOG.md",
).split("\0");
for (let i = 0; i < changes.length - 1; i += 2) {
  const path = changes[i + 1];
  const dir = dirname(path);
  const manifest = join(dir, "package.json");
  if (!existsSync(manifest)) continue; // Retired package.
  const content = changes[i] === "A" ? null : git("show", `${tag}:${path}`);
  try {
    validatePackageChangelog(dir, JSON.parse(readFileSync(manifest, "utf8")), {
      history: { version, content },
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
