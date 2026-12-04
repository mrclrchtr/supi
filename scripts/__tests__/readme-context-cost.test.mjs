import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Mechanical README rules from `.pi/skills/update-package-readme/SKILL.md` § 4 and § 5, so the
 * review only has to judge wording: every extension README has an At a glance block and a
 * Context cost table of the fixed shape, token estimates use the shared rounding, and the root
 * catalog row states only numbers that the package README states too.
 */

const ROOT = new URL("../..", import.meta.url).pathname;
const AT_A_GLANCE_ROWS = ["For", "Context cost", "Needs", "Status"];
const COST_ROWS = ["Every request", "Opt-in", "When used", "Outside your conversation"];
/** A cell that says the row costs nothing; only Every request may say so. */
const EMPTY_COST = /^(?:None|Nothing)\b/;
/** A token estimate, such as "~1,050 tokens". */
const TOKEN_ESTIMATE = /~(\d[\d,]*) tokens/g;

/** Table rows as [label, cell] pairs, with surrounding pipes and spaces removed. */
function tableRows(lines) {
  return lines
    .filter((line) => line.startsWith("|") && !/^\|\s*-/.test(line))
    .map((line) =>
      line
        .slice(1, line.endsWith("|") ? -1 : undefined)
        .split("|")
        .map((cell) => cell.trim()),
    );
}

/** The lines of a `## ` section, without its heading. */
function section(lines, heading) {
  const start = lines.indexOf(`## ${heading}`);
  if (start === -1) return undefined;
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

/** Characters ÷ 4 rounded to the nearest 50, or to the nearest 10 below 100. */
function isRoundedEstimate(value) {
  return value < 100 ? value % 10 === 0 : value % 50 === 0;
}

const numbers = (text, pattern) =>
  [...text.matchAll(pattern)].map((match) => Number(match[1].replaceAll(",", "")));

const extensionPackages = readdirSync(join(ROOT, "packages"))
  .filter((name) => name.startsWith("supi-"))
  .map((name) => ({ name, dir: join(ROOT, "packages", name) }))
  .filter(({ dir }) => existsSync(join(dir, "package.json")))
  .map((entry) => ({ ...entry, pkg: JSON.parse(readFileSync(join(entry.dir, "package.json"))) }))
  .filter(({ pkg }) => !pkg.private && pkg.pi?.extensions?.length > 0);

const rootLines = readFileSync(join(ROOT, "README.md"), "utf-8").split("\n");

describe.each(extensionPackages)("$name README", ({ name, dir }) => {
  const readme = readFileSync(join(dir, "README.md"), "utf-8");
  const lines = readme.split("\n");

  it("starts with an At a glance block before Install", () => {
    const install = lines.indexOf("## Install");
    const labels = tableRows(lines.slice(0, install === -1 ? undefined : install)).map(
      ([label]) => label,
    );
    expect(labels.filter((label) => AT_A_GLANCE_ROWS.includes(label))).toEqual(AT_A_GLANCE_ROWS);
  });

  it("has a Context cost table with the fixed rows in order", () => {
    const costSection = section(lines, "Context cost");
    expect(costSection, "## Context cost").toBeDefined();
    const rows = tableRows(costSection ?? []).filter(([label]) => label !== "When");
    // A package that adds nothing replaces the table with one sentence.
    if (rows.length === 0) return;

    const labels = rows.map(([label]) => label);
    expect(labels[0]).toBe("Every request");
    expect(labels).toEqual(COST_ROWS.filter((label) => labels.includes(label)));
    const emptyRows = rows.filter(
      ([label, cell]) => label !== "Every request" && EMPTY_COST.test(cell),
    );
    expect(
      emptyRows.map(([label]) => label),
      "rows that say None",
    ).toEqual([]);
  });

  it("rounds token estimates", () => {
    const unrounded = numbers(readme, TOKEN_ESTIMATE).filter((value) => !isRoundedEstimate(value));
    expect(unrounded).toEqual([]);
  });

  it("states every number of its root catalog row", () => {
    const row = rootLines.find((line) => line.startsWith(`| [\`${name}\`](packages/${name}/`));
    expect(row, `root README catalog row for ${name}`).toBeDefined();
    const costCell = tableRows([row ?? ""])[0]?.at(-1) ?? "";
    const missing = [...costCell.matchAll(/~\d[\d,]*/g)]
      .map(([estimate]) => estimate)
      .filter((estimate) => !readme.includes(estimate));
    expect(missing).toEqual([]);
    expect(numbers(costCell, /~(\d[\d,]*)/g).filter((value) => !isRoundedEstimate(value))).toEqual(
      [],
    );
  });
});
