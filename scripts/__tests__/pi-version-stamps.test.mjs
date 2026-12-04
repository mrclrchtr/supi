import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const ROOT = new URL("../..", import.meta.url).pathname;

/** A Pi version named in prose, such as "Pi 0.86.0" or "pi-ai 0.85.1". */
const PI_VERSION_STAMP = /\b(?:Pi|pi-ai|pi-tui|pi-coding-agent)\s+v?\d+\.\d+(?:\.\d+)?\b/g;

/**
 * Dated records keep their versions: changelogs, ADRs, ops reports, and tests that pin
 * upgrade behavior.
 */
const DATED_RECORD =
  /(?:^|\/)CHANGELOG\.md$|(?:^|\/)adr\/|^docs\/ops\/|(?:^|\/)__tests__\/|^\.scratch\//;

/**
 * CLAUDE.md: "Docs target the Pi version declared in dependencies; omit version stamps, retain
 * source references." Docs, skills, and source comments must describe the targeted Pi version
 * without naming a version number.
 */
it("current docs and source comments name no Pi version", () => {
  const files = execFileSync("git", ["ls-files", "*.md", "*.ts", "*.mjs"], {
    cwd: ROOT,
    encoding: "utf-8",
  })
    .split("\n")
    .filter((path) => path && !DATED_RECORD.test(path));

  const stamps = files.flatMap((path) => {
    const lines = readFileSync(join(ROOT, path), "utf-8").split("\n");
    return lines.flatMap((line, index) =>
      [...line.matchAll(PI_VERSION_STAMP)].map((match) => `${path}:${index + 1}: ${match[0]}`),
    );
  });

  expect(stamps).toEqual([]);
});
