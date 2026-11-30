// Generated material for the `reduce` tasks: files whose naive view floods the context, which the
// fixture repository lacks. Shapes follow session logs: a search in bundled code whose lines are
// tens of kilobytes long, JSON on a single line, and a long log. Generation is seeded, so every
// run sees the same bytes and the facts below hold.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Facts the tasks ask for; `tasks.mjs` checks answers against them. */
export const BUNDLE = { path: "vendor/cliui.js", wrapWidth: 96, minColumnWidth: 7 };
export const ISSUES = { path: "reports/open-issues.json", mostCommented: [4127, 3968, 4203] };
export const LOG = { path: "logs/ci-test.log", failed: 17, worstFile: "test/completion.mjs" };

/** Deterministic pseudo-random numbers in [0, 1) (mulberry32). */
export function seeded(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (random, items) => items[Math.floor(random() * items.length)];
const range = (count) => Array.from({ length: count }, (_, index) => index);

function write(dir, path, text) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

const VERBS = ["wrap", "pad", "align", "measure", "split", "trim", "render", "merge", "span"];
const NOUNS = ["row", "col", "cell", "line", "border", "text", "width", "indent", "ansi"];

/** One minified-looking function without a line break. */
function minifiedFunction(random, index) {
  const name = `${pick(random, VERBS)}${index.toString(36)}`;
  const noun = pick(random, NOUNS);
  const other = pick(random, NOUNS);
  const limit = 2 + Math.floor(random() * 60);
  return `function ${name}(e,t){const n=e.${noun}??t.${other};return n.length>${limit}?${pick(random, VERBS)}(n,t):n.${pick(random, VERBS)}(${limit})}`;
}

/**
 * A vendored bundle of three lines, each about 44 kB, as a minifier writes it. The two constants
 * the task asks for stand in the middle of the second line.
 */
function writeBundle(dir) {
  const random = seeded(7);
  const line = (from, extra = "") => {
    const functions = range(500).map((index) => minifiedFunction(random, from + index));
    functions.splice(250, 0, extra);
    return functions.filter(Boolean).join(";");
  };
  const constants = `const DEFAULT_WRAP_WIDTH=${BUNDLE.wrapWidth},MIN_COLUMN_WIDTH=${BUNDLE.minColumnWidth}`;
  const text = [
    "/*! cliui 9.0.1 | ISC | bundled for yargs, do not edit */",
    line(0),
    line(500, constants),
    line(1000),
    "",
  ].join("\n");
  write(dir, BUNDLE.path, text);
}

const AREAS = ["completion", "parser", "usage", "locale", "middleware", "validation", "command"];
const SYMPTOMS = ["crashes", "prints the wrong default", "ignores the alias", "hangs", "regressed"];
const LABELS = ["bug", "enhancement", "docs", "help wanted", "needs repro", "typescript", "esm"];

/** An issue export on one line, as an API or a CLI with `--json` prints it. */
function writeIssues(dir) {
  const random = seeded(11);
  const issues = range(240).map((index) => {
    const area = pick(random, AREAS);
    return {
      number: 4300 + index * 3,
      title: `${area}: ${pick(random, SYMPTOMS)} with ${pick(random, AREAS)} options`,
      labels: [...new Set([pick(random, LABELS), pick(random, LABELS)])],
      comments: Math.floor(random() * 30),
      author: `user${Math.floor(random() * 900)}`,
      created_at: `2026-${String(1 + Math.floor(random() * 11)).padStart(2, "0")}-${String(1 + Math.floor(random() * 28)).padStart(2, "0")}`,
      body: range(4)
        .map(() => `When ${area} runs after ${pick(random, AREAS)}, it ${pick(random, SYMPTOMS)}.`)
        .join(" "),
    };
  });
  // The three most commented issues are unambiguous, stand far apart in the file, and carry
  // numbers below every generated one.
  for (const [rank, at] of [57, 23, 201].entries()) {
    issues[at].number = ISSUES.mostCommented[rank];
    issues[at].comments = 90 - rank * 11;
  }
  write(dir, ISSUES.path, `${JSON.stringify(issues)}\n`);
}

const EXPECTATIONS = ["handles", "rejects", "parses", "completes", "reports"];
const TEST_FILES = ["completion", "parser", "usage", "validation", "command", "middleware"];

/** A TAP log of 4000 tests; the failures are spread over four files. */
function writeLog(dir) {
  const random = seeded(13);
  const failuresByFile = { completion: 7, parser: 5, usage: 3, validation: 2 };
  const total = 4000;
  const failing = new Map();
  for (const [file, count] of Object.entries(failuresByFile)) {
    for (let placed = 0; placed < count; ) {
      const at = 1 + Math.floor(random() * total);
      if (failing.has(at)) continue;
      failing.set(at, file);
      placed++;
    }
  }
  const lines = ["TAP version 13", `1..${total}`];
  for (let number = 1; number <= total; number++) {
    const file = failing.get(number) ?? pick(random, TEST_FILES);
    const title = `${pick(random, AREAS)} ${pick(random, EXPECTATIONS)} ${pick(random, AREAS)} options (test/${file}.mjs)`;
    if (!failing.has(number)) {
      lines.push(`ok ${number} - ${title} # time=${(random() * 40).toFixed(1)}ms`);
      continue;
    }
    lines.push(
      `not ok ${number} - ${title}`,
      "  ---",
      `  at: test/${file}.mjs:${10 + Math.floor(random() * 900)}`,
      "  operator: strictEqual",
      "  ...",
    );
  }
  lines.push(`# tests ${total}`, `# pass ${total - failing.size}`, `# fail ${failing.size}`, "");
  write(dir, LOG.path, lines.join("\n"));
}

/** Writers of the generated files; a task's `setup` calls the one it needs. */
export const MATERIALS = { bundle: writeBundle, issues: writeIssues, log: writeLog };
