import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const VERSION = "(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)";
const HEADING = new RegExp(`^## (?:\\[(${VERSION})\\]|(${VERSION}))$`);

function numericVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version);
  if (!match) throw new Error(`Invalid package version: ${version}`);
  const parts = match.slice(1).map(Number);
  if (!parts.every(Number.isSafeInteger)) throw new Error(`Invalid package version: ${version}`);
  return parts;
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

function readEntries(content, path) {
  const entries = [];
  let current;
  for (const line of content.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      const match = HEADING.exec(line.trimEnd());
      if (!match) throw new Error(`${path}: invalid version heading: ${line}`);
      const version = match[1] ?? match[2];
      current = { heading: line, version, parts: numericVersion(version), lines: [] };
      entries.push(current);
    } else if (!current && /^\s*[-+*]\s+/.test(line)) {
      throw new Error(`${path}: changelog bullet before the first version heading`);
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (entries.length === 0) throw new Error(`${path}: expected at least one versioned entry`);
  validateEntries(entries, path);
  return entries;
}

function validateEntries(entries, path) {
  const seen = new Set();
  let previous;
  for (const entry of entries) {
    const body = entry.lines.join("\n").replace(/<!--[\s\S]*?-->/g, "");
    if (!body.split("\n").some((line) => line.trim() && !/^#{1,6}\s/.test(line))) {
      throw new Error(`${path}: empty entry for ${entry.version}`);
    }
    if (seen.has(entry.version)) throw new Error(`${path}: duplicate version ${entry.version}`);
    rejectRepeatedBullets(entry, path);
    if (previous && compareVersions(previous, entry.parts) <= 0) {
      throw new Error(`${path}: versions must be in descending order`);
    }
    seen.add(entry.version);
    previous = entry.parts;
  }
}

const BULLET_KEY_WORDS = 12;

/**
 * Reject two top-level bullets in one entry that start with the same words. `merge=union` on
 * package changelogs keeps both sides of a rebased edit, so an edited bullet can return beside
 * its earlier wording without a conflict.
 */
function rejectRepeatedBullets(entry, path) {
  const starts = new Set();
  for (const line of entry.lines) {
    const bullet = /^[-*] (.+)$/.exec(line);
    if (!bullet) continue;
    const words = bullet[1].toLowerCase().split(/\s+/).slice(0, BULLET_KEY_WORDS).join(" ");
    if (starts.has(words)) {
      throw new Error(
        `${path}: entry ${entry.version} repeats a bullet starting with "${words}"; keep one wording`,
      );
    }
    starts.add(words);
  }
}

/** A package may skip releases, so even a new section at the shared tag is a history edit. */
function validateHistory(entries, path, { version, content }) {
  const cutoff = numericVersion(version);
  const released = (entry) => compareVersions(entry.parts, cutoff) <= 0;
  const published = content === null ? [] : readEntries(content, path).filter(released);
  if (!isDeepStrictEqual(entries.filter(released), published)) {
    throw new Error(
      `${path}: restore published sections from v${version} and put new notes under a newer heading`,
    );
  }

  // A union merge can also copy released bullets above an otherwise intact history.
  const releasedLines = new Set(published.flatMap((entry) => entry.lines));
  for (const entry of entries) {
    if (released(entry)) continue;
    for (const line of entry.lines) {
      if (/^[-+*] /.test(line) && releasedLines.has(line)) {
        throw new Error(
          `${path}: ${entry.version} repeats a published bullet from v${version}: ${line.slice(0, 100)}`,
        );
      }
    }
  }
}

/**
 * Validate a public Extension Package's own, regular CHANGELOG.md; other packages are exempt.
 * Development may prepare future entries. Notes use numeric release headings because Pi compares
 * numeric version cores only. A prerelease cannot publish notes for its not-yet-released stable core.
 * The history check supplies the latest stable tag's version and file content (null for a new file).
 */
export function validatePackageChangelog(packageDir, manifest, { release = false, history } = {}) {
  if (
    manifest.private === true ||
    !Array.isArray(manifest.pi?.extensions) ||
    !manifest.pi.extensions.length
  ) {
    return;
  }
  const path = join(packageDir, "CHANGELOG.md");
  if (manifest.pi.changelogPath !== undefined) {
    throw new Error(`${path}: use Pi's default changelog path, without pi.changelogPath`);
  }
  let content;
  try {
    if (!lstatSync(path).isFile()) throw new Error("not a regular file");
    content = readFileSync(path, "utf8");
  } catch (cause) {
    throw new Error(`${path}: expected a readable regular file; actual ${cause.message}`, {
      cause,
    });
  }
  const entries = readEntries(content, path);
  if (history) validateHistory(entries, path, history);
  if (!release) return;
  const comparison = compareVersions(entries[0].parts, numericVersion(manifest.version));
  const prerelease = manifest.version.split("+")[0].includes("-");
  if (comparison > 0 || (comparison === 0 && prerelease)) {
    throw new Error(
      `${path}: version ${entries[0].version} is newer than package version ${manifest.version}`,
    );
  }
}
