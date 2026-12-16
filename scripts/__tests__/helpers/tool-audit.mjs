import { globSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const packages = fileURLToPath(new URL("../../../packages/", import.meta.url));

// Discover either half so a missing spec or guidance module fails its audit instead of
// silently dropping a tool. Shared helpers and collection adapters have neither.
const files = globSync("*/src/tool/*/{spec,guidance}.ts", { cwd: packages });
export const toolDirectories = [...new Set(files.map(dirname))]
  .sort((a, b) => a.localeCompare(b))
  .map((directory) => ({
    pkg: directory.split(sep)[0],
    name: basename(directory),
    path: join(packages, directory),
  }));
if (toolDirectories.length === 0) {
  throw new Error(`No SuPi tool directories discovered under ${packages}`);
}

/** Reviewer-only tools declare their schemas and descriptions inside the review_run workflow. */
export async function reviewChildSpecs() {
  const { REVIEW_CHILD_TOOL_SPECS } = await import(
    "../../../packages/supi-review/src/tool/review_run/child-tools.ts"
  );
  return Object.values(REVIEW_CHILD_TOOL_SPECS);
}
