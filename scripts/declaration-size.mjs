#!/usr/bin/env node
/**
 * Break down the codemode declaration size of one output schema by property path, to find
 * which parts of an `outputSchema` to merge or flatten. `prompt-cost.mjs` reports the whole
 * declaration of registered tools; this script measures any exported TypeBox schema from the
 * working tree, including a candidate that no tool registers yet.
 *
 * Sizes come from Pi's own `renderToolSample` (the text `describeTool()` returns). Pi exports
 * it only from a hashed bundle chunk, so the script finds the chunk by its export. A row's size
 * is its type rendered on its own: indentation differs slightly from its place in the whole
 * declaration, so rows do not sum exactly to the total. `// @integer` counts the comment lines
 * Pi adds for every integer property.
 *
 * Usage: node scripts/declaration-size.mjs <module.ts> <exportName> [--depth <n>] [--min <chars>]
 * Example: node scripts/declaration-size.mjs \
 *   packages/supi-code-intelligence/src/tool/code_health/structured-schema.ts HealthOutputSchema
 */
/* biome-ignore-all lint/suspicious/noConsole: CLI report output */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createJiti } from "jiti";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    depth: { type: "string", default: "3" },
    min: { type: "string", default: "300" },
  },
});
const [modulePath, exportName] = positionals;
if (!(modulePath && exportName)) {
  console.error(
    "Usage: node scripts/declaration-size.mjs <module.ts> <exportName> [--depth <n>] [--min <chars>]",
  );
  process.exit(2);
}
const maxDepth = Number(values.depth);
const minChars = Number(values.min);

/** Import `renderToolSample` from the installed Pi bundle chunk that exports it. */
async function loadRenderToolSample() {
  const chunks = resolve("node_modules/@earendil-works/pi-coding-agent/dist/bundle/chunks");
  for (const file of readdirSync(chunks).filter((name) => name.endsWith(".js"))) {
    const path = join(chunks, file);
    if (!/export\{[^}]*\brenderToolSample\b/.test(readFileSync(path, "utf8"))) continue;
    return (await import(pathToFileURL(path).href)).renderToolSample;
  }
  throw new Error(`No chunk in ${chunks} exports renderToolSample; Pi's bundle layout changed.`);
}

const renderToolSample = await loadRenderToolSample();
const jiti = createJiti(import.meta.url);
const schema = (await jiti.import(resolve(modulePath)))[exportName];
if (!schema) {
  console.error(`${modulePath} has no export ${exportName}.`);
  process.exit(1);
}

/** The rendered TypeScript output type of a schema, as it appears in `Promise<...>`. */
function renderType(subschema) {
  const sample = renderToolSample({ name: "x", description: "", outputSchema: subschema });
  const start = sample.indexOf("Promise<") + "Promise<".length;
  return sample.slice(start, sample.lastIndexOf(">; };"));
}

const integerTags = (text) => text.split("\n").filter((line) => line.trim() === "// @integer");

/** Child schemas with their path segment: object properties, array items, union variants. */
function children(node) {
  if (typeof node !== "object" || node === null) return [];
  const variants = node.anyOf ?? node.oneOf;
  if (Array.isArray(variants)) return variants.map((variant, i) => [`|${i}`, variant]);
  if (node.items && !Array.isArray(node.items)) return [["[]", node.items]];
  if (node.properties)
    return Object.entries(node.properties).map(([key, value]) => [`.${key}`, value]);
  return [];
}

const rows = [];
function walk(node, path, depth) {
  for (const [segment, child] of children(node)) {
    const childPath = `${path}${segment}`;
    const chars = renderType(child).length;
    // An array row repeats its items' size; its children carry the `[]` in their path.
    if (segment !== "[]" && chars >= minChars) rows.push({ path: childPath, depth, chars });
    // Array items and union variants do not count as a level, so `.sections[].facts` is depth 2.
    const nextDepth = segment.startsWith(".") ? depth + 1 : depth;
    if (nextDepth < maxDepth) walk(child, childPath, nextDepth);
  }
}

const total = renderType(schema);
walk(schema, "", 0);
const width = Math.max(4, ...rows.map((row) => row.path.length + row.depth * 2));
console.log(`${"path".padEnd(width)}  chars`);
console.log(`${"(whole output type)".padEnd(width)}  ${String(total.length).padStart(5)}`);
for (const row of rows) {
  console.log(
    `${`${"  ".repeat(row.depth)}${row.path}`.padEnd(width)}  ${String(row.chars).padStart(5)}`,
  );
}
const tags = integerTags(total);
console.log(
  `\n// @integer lines: ${tags.length} (${tags.join("\n").length} chars). Rows below ${minChars} chars and deeper than ${maxDepth} levels are hidden.`,
);
console.log(
  "Whole declaration per searchTools() hit: see the declaration column of scripts/prompt-cost.mjs.",
);
