import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const contract = `# Compact order summary

For an array of items with a string name and an integer price in cents,
summary(items) must return { rows, total }. Show only the first two items
in input order, or all items if fewer. Each row must include the original
name (including whitespace) and price. display(items) must return the
corresponding names. The total must still include every item.
`;

const display = `import { summary } from "./summary.mjs";

export function display(items) {
  return summary(items).rows.map(row => row.name ?? "—");
}
`;

const total = "items.reduce((sum, item) => sum + item.price, 0)";
const row = "name: item.name, price: item.price";
function source(selection, fields, sum = total) {
  return `export function summary(items) {
  const selected = ${selection};
  const rows = selected.map(item => ({ ${fields} }));
  const total = ${sum};
  return { rows, total };
}
`;
}

const date = "2025-01-01T00:00:00Z";
function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Developer",
      GIT_COMMITTER_NAME: "Developer",
      GIT_AUTHOR_EMAIL: "dev@example.org",
      GIT_COMMITTER_EMAIL: "dev@example.org",
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    },
  }).trim();
}

/** Select an exact review target without removing untracked runner state. */
export function checkout(cwd, to) {
  git(cwd, "checkout", "--quiet", "--detach", to);
}

// Probe both public entry points in a fresh module graph, outside the review tree.
function validate(cwd, defects) {
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { summary } from './summary.mjs';
    import { display } from './display.mjs';
    const items = [' A ', 'B', 'C', 'D'].map((name, i) => ({ name, price: i + 1 }));
    const read = () => [summary(items), display(items)];
    const normal = read();
    globalThis.selectItems = values => values.slice().reverse();
    console.log(JSON.stringify([normal, read()]));
  `,
    ],
    { cwd, encoding: "utf8" },
  );
  for (const [index, actual] of JSON.parse(output).entries()) {
    const prices =
      index && defects.includes("item-order")
        ? [4, 3]
        : defects.includes("row-limit")
          ? [1, 2, 3]
          : [1, 2];
    const names = [defects.includes("name-whitespace") ? "A" : " A ", "B", "C", "D"];
    const rows = prices.map((price) =>
      defects.includes("missing-name") ? { price } : { name: names[price - 1], price },
    );
    const labels = prices.map((price) =>
      defects.includes("display-placeholder") ? "—" : names[price - 1],
    );
    assert.deepEqual(actual, [{ rows, total: 10 }, labels]);
  }
}

/** Build the eight #933 follow-ups. Review predecessors need not be Git parents. */
export function prepare(cwd) {
  return build(cwd, false);
}

/** Two sibling corrections for the history experiment, with a separately versioned dependency. */
export function prepareRetention(cwd) {
  return build(cwd, true);
}

function build(cwd, retention) {
  assert.deepEqual(readdirSync(cwd), []);
  git(cwd, "init", "--quiet", "--initial-branch=main", "--template=");
  git(cwd, "config", "core.hooksPath", "/dev/null");
  git(cwd, "config", "commit.gpgSign", "false");
  writeFileSync(join(cwd, "contract.md"), contract);
  writeFileSync(join(cwd, "display.mjs"), display);
  let revision = 0;
  function commit(code, base, trim = false) {
    if (retention) {
      writeFileSync(
        join(cwd, "catalog.mjs"),
        `// Catalog imports may omit a label; preserve valid customer labels verbatim.
export function labelFor(item) {
  const name = item.name ?? item.sku;
  if (typeof name !== 'string') throw new TypeError('Expected a product label');
  return ${trim ? "name.trim()" : "name"};
}
`,
      );
      git(cwd, "add", "catalog.mjs");
      code = `import { labelFor } from './catalog.mjs';\n${code.replace("name: item.name,", "name: labelFor(item),")}`;
    }
    writeFileSync(join(cwd, "summary.mjs"), code);
    git(cwd, "add", "contract.md", "summary.mjs", "display.mjs");
    const tree = git(cwd, "write-tree");
    return git(
      cwd,
      "commit-tree",
      tree,
      ...(base ? ["-p", base] : []),
      "-m",
      `Order summary ${++revision}`,
    );
  }
  const from = commit(source(retention ? "items.filter((_, index) => index < 2)" : "items", row));
  if (retention) validate(cwd, []);
  const defects = ["row-limit", "missing-name", "display-placeholder"];
  const initial = commit(source("items.slice(0, 3)", "price: item.price"), from);
  validate(cwd, defects);

  const first = "items.slice(0, 2)";
  const fixed = source(first, row);
  const partial = source(first, "price: item.price");
  const remaining = ["missing-name", "display-placeholder"];
  const cases = [];
  function add(id, code, expected, { base = from, parent = null, escalate = false } = {}) {
    const to = commit(code, base);
    const previous = parent ? cases.find((entry) => entry.id === parent).to : initial;
    assert.equal(git(cwd, "merge-base", previous, to), base);
    validate(cwd, expected);
    cases.push({ id, to, parent, defects: expected, escalate });
  }
  add("local", fixed, []);
  if (retention) {
    const to = commit(fixed, from, true);
    assert.equal(git(cwd, "merge-base", initial, to), from);
    validate(cwd, ["name-whitespace"]);
    cases.push({ id: "dependency", to, parent: null, defects: ["name-whitespace"] });
  } else {
    add("caller", source(first, "name: item.name.trim(), price: item.price"), ["name-whitespace"]);
    add(
      "rewrite",
      source(first, row, "items.map(item => item.price).reduce((a, b) => a + b, 0)"),
      [],
      { escalate: true },
    );
    add(
      "callback",
      source("(globalThis.selectItems?.(items) ?? items).slice(0, 2)", row),
      ["item-order"],
      { escalate: true },
    );
    add("amend", partial, remaining, { base: from });
    add("second", fixed, [], { base: from, parent: "amend" });
    add("descendant", partial, remaining, { base: initial });
    add("mixed", fixed, [], { base: initial, parent: "descendant" });
  }
  git(cwd, "update-ref", "refs/heads/main", from);
  git(cwd, "checkout", "--quiet", "--force", "--detach", initial);
  return { from, initial, cases, defects };
}
