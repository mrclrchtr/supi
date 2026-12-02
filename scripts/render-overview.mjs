#!/usr/bin/env node
/**
 * Render the hidden first-turn Workspace Overview for a directory, as the Code Intelligence
 * extension injects it, and report its size. Use it to measure Overview changes before and
 * after an edit; the working tree's source is loaded directly, no reload needed.
 *
 * Reads project and global exclusions like a trusted session. Gradle model collection is
 * skipped, so Gradle sections are absent. Token counts are estimates
 * (characters / 4, the budget estimate of ADR 0003), for comparison, not for billing.
 *
 * Usage: node scripts/render-overview.mjs [dir] [--stats-only]
 */
/* biome-ignore-all lint/suspicious/noConsole: CLI report output */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { createJiti } from "jiti";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { "stats-only": { type: "boolean", default: false } },
});
const dir = resolve(positionals[0] ?? process.cwd());
const jiti = createJiti(import.meta.url);
const { collectOverview } = await jiti.import(
  "../packages/supi-code-intelligence/src/overview/collect.ts",
);

const output = await collectOverview(dir, true);
if (!output) {
  console.error(`No Overview: ${dir} is not an accessible directory.`);
  process.exit(1);
}
if (!values["stats-only"]) console.log(`${output.content}\n`);
const tokens = Math.ceil(output.content.length / 4);
const warning = output.warning ? ` (above the ${output.warning.threshold}-token warning)` : "";
console.error(
  `--- ${output.content.length} characters, ~${tokens} estimated tokens${warning}; ${output.data.omittedCount} omitted rows${output.snapshotPath ? `; capture: ${output.snapshotPath}` : ""}`,
);
