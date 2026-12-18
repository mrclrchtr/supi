import { basename } from "node:path";

// Match the entire input, including horizontal whitespace only. Never accept arbitrary
// option values: even a quoted argument can run another command via substitution.
const LAND =
  /^(?:cd[ \t]+\.\.\/([\w.-]+)[ \t]*&&[ \t]*)?(?:node[ \t]+bin\/devkit\.mjs|(?:pnpm[ \t]+exec[ \t]+)?devkit)[ \t]+land(?:[ \t]+--compact|[ \t]+--expect[ \t]+[0-9]+)?$/;

/** Recognize a literal land invocation in this worktree or a named sibling. */
export function devkitLand(command: string, cwd: string | undefined) {
  const match = LAND.exec(command);
  if (!match) return;
  const target = match[1] ?? basename(cwd ?? "");
  if (!/^[\w.-]+$/.test(target) || target === "." || target === "..") return;
  return { operation: "devkit land", target };
}
