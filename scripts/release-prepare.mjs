import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { hasRemoteTag, versionHeadings } from "./changelog-headings.mjs";
import { firstChangelogSection, releaseSubjectVersion } from "./release-candidate.mjs";
import { validateReleaseIdentity } from "./release-validation.mjs";

const STABLE = /^(\d+)\.(\d+)\.(\d+)$/;

function run(command, args) {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

const git = (...args) => run("git", args).trim();
// Resolve the workspace-pinned binary; `pnpm exec` would add noise and slow repeated calls.
const cliff = (...args) => run(process.env.GIT_CLIFF ?? "git-cliff", args);

function compareVersions(left, right) {
  const a = STABLE.exec(left).slice(1).map(Number);
  const b = STABLE.exec(right).slice(1).map(Number);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Root plus every non-private package share the release version. */
function lockstepManifests() {
  const paths = ["package.json"];
  for (const entry of readdirSync("packages", { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const path = join("packages", entry.name, "package.json");
    try {
      if (readJson(path).private !== true) paths.push(path);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return paths;
}

/** Return public package directories with their manifests. */
function publicPackages() {
  return lockstepManifests()
    .filter((path) => path !== "package.json")
    .map((path) => ({ dir: path.slice(0, -"/package.json".length), manifest: readJson(path) }));
}

/** Extension Packages own package changelogs; the others are bundled libraries. */
const isExtensionPackage = ({ manifest }) => (manifest.pi?.extensions?.length ?? 0) > 0;

function setVersion(path, version) {
  const text = readFileSync(path, "utf8");
  const pkg = JSON.parse(text);
  if (pkg.version === version) return false;
  // Keep key order and the file's indentation; manifests are tool-formatted JSON.
  const indent = /^[ \t]+/m.exec(text)?.[0] ?? "";
  writeFileSync(path, `${JSON.stringify({ ...pkg, version }, null, indent)}\n`);
  return true;
}

/** Highest stable release version reachable from HEAD, without the v prefix. */
export function latestTag() {
  const tags = git("tag", "--list", "v*.*.*", "--merged", "HEAD")
    .split("\n")
    .map((tag) => tag.slice(1))
    .filter((version) => STABLE.test(version))
    .sort(compareVersions);
  return tags.at(-1) ?? "";
}

/** The newest Release Commit for an untagged version, if main already carries one. */
function pendingReleaseCommit(version) {
  for (const sha of git("log", "--format=%H", "--first-parent", "-n", "200").split("\n")) {
    if (releaseSubjectVersion(sha) === version) return sha;
  }
  return "";
}

function selectVersion(requested, previous) {
  const current = readJson("package.json").version;
  const tagged = (version) => git("tag", "--list", `v${version}`) !== "";
  let version = requested;
  if (!version) {
    version =
      STABLE.test(current) &&
      !tagged(current) &&
      (!previous || compareVersions(current, previous) > 0)
        ? current
        : cliff("--bumped-version").trim().replace(/^v/, "");
    // git-cliff returns the latest tag when nothing is release-relevant.
    if (version === previous) throw new Error(`No release-relevant commits since v${previous}`);
  }
  validateReleaseIdentity("0".repeat(40), version);
  if (!STABLE.test(version)) throw new Error(`${version}: prepare stable versions only`);
  if (tagged(version)) throw new Error(`v${version} already exists; choose a newer version`);
  if (previous && compareVersions(version, previous) <= 0) {
    throw new Error(`${version} must be newer than the latest tag v${previous}`);
  }
  return version;
}

function requireCleanMain() {
  if (git("status", "--porcelain")) throw new Error("Working tree must be clean");
  if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") throw new Error("Prepare on main");
  let upstream;
  try {
    upstream = git("rev-parse", "--verify", "origin/main");
  } catch (cause) {
    throw new Error("origin/main is missing; fetch it first", { cause });
  }
  if (upstream !== git("rev-parse", "HEAD")) {
    throw new Error("main must match origin/main; pull or push first");
  }
}

/** Keep curated notes of a pending version: rename them instead of stacking a second section. */
function requireNoOtherPendingSection(first, version, previous) {
  if (first === version || !STABLE.test(first) || git("tag", "--list", `v${first}`) !== "") return;
  if (previous && compareVersions(first, previous) <= 0) return;
  throw new Error(
    `CHANGELOG.md starts with untagged ${first}; rename that heading to ${version} and commit, or omit --version`,
  );
}

/** Insert a section before the first version section so the "# Changelog" title stays on top. */
function insertSection(changelog, section) {
  const index = changelog.search(/^## /m);
  const head = index === -1 ? `${changelog.trimEnd()}\n\n` : changelog.slice(0, index);
  const rest = index === -1 ? "" : changelog.slice(index);
  writeFileSync("CHANGELOG.md", `${head}${section}\n\n${rest}`.replace(/\n*$/, "\n"));
}

/** Draft lines of one package, ignoring commits that only touch its own changelog. */
function draftPackage(dir, releaseArgs, tag) {
  return cliff(
    ...releaseArgs,
    "--tag",
    tag,
    "--strip",
    "all",
    "--include-path",
    `${dir}/**`,
    "--exclude-path",
    `${dir}/CHANGELOG.md`,
  )
    .trim()
    .split(/\n(?=### |\* )/)
    .map((block) => block.trimEnd())
    .filter((block) => block.startsWith("* ") || block.startsWith("### "));
}

/**
 * Package notes may still be missing from an earlier attempt, so drafts span the whole release.
 * Library packages have no changelog; their drafts name the Extension Packages that bundle them,
 * because a library change reaches users only through those packages' notes.
 */
function packageDrafts(previous, tag) {
  const releaseArgs = previous ? [`v${previous}..HEAD`] : ["--unreleased"];
  const all = publicPackages();
  const extensions = all.filter(isExtensionPackage);
  const packages = [];
  for (const pkg of all) {
    const bundledBy = extensions
      .filter(({ manifest }) => manifest.bundledDependencies?.includes(pkg.manifest.name))
      .map(({ dir }) => dir);
    const extension = isExtensionPackage(pkg);
    if (!extension && bundledBy.length === 0) continue;
    const notes = draftPackage(pkg.dir, releaseArgs, tag);
    if (notes.some((line) => line.startsWith("* "))) {
      packages.push({ dir: pkg.dir, notes, ...(extension ? {} : { bundledBy }) });
    }
  }
  return packages;
}

/** A shared bullet retains every package path, including the consumers of bundled libraries. */
function draftChanges(packages) {
  const changes = new Map();
  for (const { dir, notes, bundledBy } of packages) {
    const label = bundledBy ? `${dir} (library, bundled by ${bundledBy.join(", ")})` : dir;
    let section;
    for (const note of notes) {
      if (note.startsWith("### ")) {
        section = `#${note}`;
        continue;
      }
      const key = `${section}\n${note}`;
      if (!changes.has(key)) changes.set(key, { section, note, labels: new Set() });
      changes.get(key).labels.add(label);
    }
  }
  return changes.values();
}

function groupedDrafts(packages) {
  const groups = new Map();
  for (const { section, note, labels } of draftChanges(packages)) {
    const title = [...labels].join(", ");
    if (!groups.has(title))
      groups.set(title, { title, shared: labels.size > 1, sections: new Map() });
    const { sections } = groups.get(title);
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section).push(note);
  }
  return [...groups.values()].sort((a, b) => Number(b.shared) - Number(a.shared));
}

/** Package changelog headings without a tag other than the prepared version belong to it. */
function untaggedPackageHeadings(version) {
  const headings = [];
  const tags = new Set(git("tag", "--list", "v*.*.*").split("\n"));
  const missing = new Set(
    [`v${readJson("package.json").version}`, `v${version}`].filter((tag) => !tags.has(tag)),
  );
  for (const { dir } of publicPackages().filter(isExtensionPackage)) {
    let versions;
    try {
      versions = versionHeadings(readFileSync(join(dir, "CHANGELOG.md"), "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    for (const heading of versions) {
      if (!tags.has(`v${heading}`)) missing.add(`v${heading}`);
    }
    const pending = versions.filter((heading) => heading !== version && !tags.has(`v${heading}`));
    if (pending.length) headings.push({ dir, heading: pending.join(", ") });
  }
  if (missing.size && hasRemoteTag([...missing])) {
    throw new Error(
      "Missing published release tags. Run git fetch origin --tags and retry preparation.",
    );
  }
  return headings;
}

/**
 * Prepare a SuPi release in the working tree for agent editing. Never commits, tags, or pushes.
 * Re-preparing an untagged version keeps the edited changelog section and drafts only root
 * commits added since the previous Release Commit for that version. Package drafts always span
 * all commits since the latest tag.
 */
export function prepareRelease({ version: requested = "" } = {}) {
  requireCleanMain();
  const previous = latestTag();
  const version = selectVersion(requested, previous);
  const tag = `v${version}`;
  const pending = pendingReleaseCommit(version);
  const range = pending ? `${pending}..HEAD` : previous ? `v${previous}..HEAD` : "";
  const changelog = readFileSync("CHANGELOG.md", "utf8");
  const first = firstChangelogSection(changelog).version;
  requireNoOtherPendingSection(first, version, previous);
  const reprepared = first === version;

  const draft = cliff(
    ...(range ? [range] : ["--unreleased"]),
    "--tag",
    tag,
    "--strip",
    "all",
  ).trim();
  if (!reprepared && !draft) {
    throw new Error(`No release-relevant commits since ${previous ? `v${previous}` : "the start"}`);
  }
  const untaggedHeadings = untaggedPackageHeadings(version);
  const changed = lockstepManifests().filter((path) => setVersion(path, version));
  if (!reprepared) {
    insertSection(changelog, draft);
    changed.push("CHANGELOG.md");
  }
  return {
    version,
    previous,
    range,
    reprepared,
    changed,
    draft: draft || "(no new release-relevant commits)",
    packages: packageDrafts(previous, tag),
    untaggedHeadings,
  };
}

function report(result) {
  const lines = [
    `# Prepared SuPi ${result.version}`,
    "",
    `- Previous tag: ${result.previous ? `v${result.previous}` : "none"}`,
    `- Commit range: ${result.range || "all"}`,
    `- Changed files: ${result.changed.length ? result.changed.join(", ") : "none"}`,
    "",
  ];
  if (result.reprepared) {
    lines.push(
      `## Re-prepared ${result.version}`,
      "",
      `CHANGELOG.md already starts with ${result.version}; its notes were kept. Add these new commits where relevant:`,
      "",
      result.draft,
      "",
    );
  } else {
    lines.push(
      "## Root draft",
      "",
      "CHANGELOG.md now starts with this draft:",
      "",
      result.draft,
      "",
    );
  }
  lines.push(
    "## Package drafts",
    "",
    `Commits since ${result.previous ? `v${result.previous}` : "the start"} touching each Extension Package or bundled library:`,
    "",
  );
  if (result.packages.length === 0)
    lines.push("No Extension Package has release-relevant commits.", "");
  for (const { title, shared, sections } of groupedDrafts(result.packages)) {
    lines.push(`### ${shared ? "Shared: " : ""}${title}`, "");
    for (const [section, notes] of sections) lines.push(section, ...notes);
    lines.push("");
  }
  if (result.untaggedHeadings.length > 0) {
    lines.push(
      "## Untagged package headings",
      "",
      `Rename these headings to ## [${result.version}], merging with an existing ${result.version} entry:`,
      "",
      ...result.untaggedHeadings.map(({ dir, heading }) => `- ${dir}/CHANGELOG.md: ${heading}`),
      "",
    );
  }
  lines.push(
    "## Next steps",
    "",
    "1. Curate the first CHANGELOG.md section; it becomes the GitHub release body.",
    "2. Add user-relevant entries to package CHANGELOG.md files (docs/conventions/package-changelogs.md).",
    `3. Review git diff, then commit "chore: release ${result.version}" (add --allow-empty when nothing changed) and push to main.`,
  );
  return lines.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { values } = parseArgs({ options: { version: { type: "string" } } });
    console.log(report(prepareRelease(values)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
