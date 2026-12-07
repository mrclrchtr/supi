import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The built-in LSP route tables in the supi-lsp and supi-code-intelligence READMEs restate
 * `packages/supi-lsp/src/config/defaults.json`. Keep them in step with it: every route appears
 * once, with its command, file extensions, and (in the supi-lsp matrix) arguments and root markers.
 */

const ROOT = new URL("../..", import.meta.url).pathname;
const { servers } = JSON.parse(
  readFileSync(join(ROOT, "packages/supi-lsp/src/config/defaults.json"), "utf-8"),
);

/** Strings in code-unit order. */
const sorted = (values) => [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** Body rows of the first table after `heading`, as trimmed cells. */
function tableAfter(file, heading) {
  const lines = readFileSync(join(ROOT, file), "utf-8").split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) throw new Error(`${file} has no heading "${heading}".`);
  const first = lines.findIndex((line, index) => index > start && line.startsWith("|"));
  const end = lines.findIndex((line, index) => index > first && !line.startsWith("|"));
  return lines.slice(first + 2, end === -1 ? undefined : end).map((line) =>
    line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim()),
  );
}

/** The inline-code spans of a cell. */
const codeSpans = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]);

/** The `.ext` suffixes of a cell, without dots and sorted. */
const extensions = (cell) => sorted([...cell.matchAll(/`\.([^`]+)`/g)].map((match) => match[1]));

const routeForExtensions = (cell) =>
  Object.keys(servers).find(
    (key) => JSON.stringify(sorted(servers[key].fileTypes)) === JSON.stringify(extensions(cell)),
  );

describe("supi-lsp built-in route matrix", () => {
  const rows = tableAfter("packages/supi-lsp/README.md", "### Built-in route matrix");

  it("lists every built-in route once", () => {
    const keys = rows.map(([language]) => /— `([^`]+)`/.exec(language)?.[1]);
    expect(sorted(keys)).toEqual(sorted(Object.keys(servers)));
  });

  it.each(rows)("matches defaults.json for %s", (language, command, fileTypes, markers) => {
    const key = /— `([^`]+)`/.exec(language)?.[1];
    const server = servers[key];
    expect(server, `unknown route ${key}`).toBeDefined();
    // Shell quoting in the README, such as R's 'languageserver::run()', is not part of the args.
    const launches = codeSpans(command).map((span) => span.replaceAll("'", ""));
    expect(launches).toContain([server.command, ...server.args].join(" "));
    expect(extensions(fileTypes)).toEqual(sorted(server.fileTypes));
    expect(codeSpans(markers)).toEqual(server.rootMarkers);
    expect(markers.includes("required")).toBe(server.requireRootMarker === true);
  });
});

describe("supi-code-intelligence language support table", () => {
  const rows = tableAfter("packages/supi-code-intelligence/README.md", "## Language support");

  it("lists every built-in route once", () => {
    expect(sorted(rows.map(([, , fileTypes]) => routeForExtensions(fileTypes)))).toEqual(
      sorted(Object.keys(servers)),
    );
  });

  it.each(rows)("names the default command for %s", (language, command, fileTypes) => {
    const key = routeForExtensions(fileTypes);
    expect(key, `no route has the extensions of ${language}`).toBeDefined();
    expect(codeSpans(command)[0]).toBe(servers[key].command);
  });
});
