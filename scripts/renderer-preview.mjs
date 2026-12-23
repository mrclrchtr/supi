import { parseArgs } from "node:util";
import {
  TUI_RENDER_DEFAULT_WIDTH,
  TUI_RENDER_FORMATS,
  TUI_RENDER_MAX_WIDTH,
  TUI_RENDER_MIN_WIDTH,
} from "@mrclrchtr/supi-core/renderer-capture";
import {
  agentResultFixtures,
  agentRunFixtures,
} from "../packages/supi-agent/__tests__/helpers/renderer-fixtures.ts";
import { codemodeFixtures } from "../packages/supi-codemode/__tests__/helpers/renderer-fixtures.ts";
import { consultingRunFixtures } from "../packages/supi-consulting/__tests__/helpers/renderer-fixtures.ts";
import { bashFixtures } from "../packages/supi-extras/__tests__/helpers/renderer-fixtures.ts";
import { reviewRunFixtures } from "../packages/supi-review/__tests__/helpers/renderer-fixtures.ts";

const registry = new Map([
  ["codemode", codemodeFixtures],
  ["bash", bashFixtures],
  ["agent_run", agentRunFixtures],
  ["agent_result", agentResultFixtures],
  ["review_run", reviewRunFixtures],
  ["consulting_run", consultingRunFixtures],
]);

function parseWidths(value) {
  return value.split(",").map((part) => {
    const width = Number(part);
    if (!Number.isInteger(width) || width < TUI_RENDER_MIN_WIDTH || width > TUI_RENDER_MAX_WIDTH)
      throw new Error(
        `Widths must be integers from ${TUI_RENDER_MIN_WIDTH} to ${TUI_RENDER_MAX_WIDTH}`,
      );
    return width;
  });
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      width: { type: "string", default: String(TUI_RENDER_DEFAULT_WIDTH) },
      format: { type: "string", default: "plain" },
      expanded: { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
  });
  const [tool, name] = positionals;
  const fixtures = registry.get(tool);
  if (values.help || positionals.length !== 2 || !fixtures || !Object.hasOwn(fixtures, name)) {
    const usage = [
      "pnpm renderer:preview <tool> <fixture> [--width 20,80] [--format plain|ansi|marked] [--expanded]",
      ...Array.from(registry, ([key, entries]) => `  ${key}: ${Object.keys(entries).join(", ")}`),
    ].join("\n");
    if (!values.help) throw new Error(usage);
    console.log(usage);
    return;
  }
  if (!TUI_RENDER_FORMATS.includes(values.format))
    throw new Error("Expected plain, ansi or marked");
  const widths = parseWidths(values.width);
  for (const width of widths) {
    const row = await fixtures[name]({ width, format: values.format, expanded: values.expanded });
    if (row.rendererErrors.length) throw new Error(JSON.stringify(row.rendererErrors));
    if (row.running && !row.running.applied)
      console.error("This view cannot simulate elapsed time. Only the started call is shown.");
    if (widths.length > 1) console.log(`--- ${width} columns ---`);
    process.stdout.write(`${row.lines.join("\n")}\n`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
