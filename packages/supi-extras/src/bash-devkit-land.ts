import { basename } from "node:path";

// Match the entire input, including horizontal whitespace only. Never accept arbitrary
// option values: even a quoted argument can run another command via substitution.
const LAND =
  /^(?:cd[ \t]+\.\.\/([\w.-]+)[ \t]*&&[ \t]*)?(?:node[ \t]+bin\/devkit\.mjs|(?:pnpm[ \t]+exec[ \t]+)?devkit)[ \t]+land((?:[ \t]+(?:--compact|--jsonl|--plan|--dry-run|--no-rebase|--each[ \t]+(?:"pnpm typecheck:ai"|'pnpm typecheck:ai')|--(?:expect|timeout|retries)[ \t]+[0-9]+))*)$/;

/** Recognize a literal land invocation in this worktree or a named sibling. */
export function devkitLand(command: string, cwd: string | undefined) {
  const match = LAND.exec(command);
  if (!match) return;
  const target = match[1] ?? basename(cwd ?? "");
  if (!/^[\w.-]+$/.test(target) || target === "." || target === "..") return;
  const flags: string[] = match[2]?.match(/--[\w-]+/g) ?? [];
  const jsonl = flags.includes("--jsonl");
  if (new Set(flags).size !== flags.length) return;
  if (
    !jsonl &&
    (flags.length > 1 || flags.some((flag) => flag !== "--compact" && flag !== "--expect"))
  )
    return;
  const each = flags.includes("--each") ? "each: pnpm typecheck:ai" : undefined;
  return { operation: "devkit land", target, jsonl, each };
}
