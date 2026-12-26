import { parseArgs } from "node:util";
import {
  captureToolRow,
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
import {
  reviewCollectionFixtures,
  reviewRunFixtures,
} from "../packages/supi-review/__tests__/helpers/renderer-fixtures.ts";

const registry = new Map([
  ["codemode", codemodeFixtures],
  ["bash", bashFixtures],
  ["agent_run", agentRunFixtures],
  ["agent_result", { ...agentResultFixtures, ...reviewCollectionFixtures }],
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

function checkRenderer(row) {
  for (const [slot, kind] of Object.entries(row.renderer)) {
    if (kind === "fallback") console.error(`${slot}: generic fallback`);
  }
  if (row.rendererErrors.length) throw new Error(JSON.stringify(row.rendererErrors));
}

function drawScenario(view) {
  try {
    return captureToolRow(view);
  } catch (error) {
    const state = view.expanded ? "expanded" : "collapsed";
    throw new Error(`Render failed (${state}, ${view.width} columns): ${error.message}`, {
      cause: error,
    });
  }
}

function printScenario(frame, widths, format) {
  const { toolName, result } = frame.selection;
  console.log(`--- ${toolName} content (temporary reports removed on exit) ---`);
  console.log(result.content.map((block) => block.text).join("\n") || "(missing content)");
  console.log("--- structuredContent ---");
  console.log(JSON.stringify(result.structuredContent, null, 2) ?? "(missing structuredContent)");
  for (const width of widths) {
    console.log(`--- ${width} columns ---`);
    for (const expanded of [false, true]) {
      console.log(expanded ? "--- expanded ---" : "--- collapsed ---");
      const row = drawScenario({ ...frame, expanded, width, format });
      console.log(row.lines.join("\n"));
      checkRenderer(row);
    }
  }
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
  const scenario = tool === "review_run" && name === "github-sources";
  const known = scenario || (fixtures && Object.hasOwn(fixtures, name));
  if (values.help || positionals.length !== 2 || !known) {
    const usage = [
      "pnpm renderer:preview <tool> <fixture> [--width 20,80] [--format plain|ansi|marked] [--expanded]",
      "  review_run github-sources: execute offline and show both views",
      ...Array.from(registry, ([key, entries]) => `  ${key}: ${Object.keys(entries).join(", ")}`),
    ].join("\n");
    if (!values.help) throw new Error(usage);
    console.log(usage);
    return;
  }
  if (!TUI_RENDER_FORMATS.includes(values.format))
    throw new Error("Expected plain, ansi or marked");
  const widths = parseWidths(values.width);
  if (scenario) {
    const { previewReview } = await import("./preview-review.mjs");
    return previewReview((frame) => printScenario(frame, widths, values.format));
  }
  for (const width of widths) {
    const row = await fixtures[name]({ width, format: values.format, expanded: values.expanded });
    checkRenderer(row);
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
