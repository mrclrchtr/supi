// Bash hints — three habits that cost a retry or return wrong output in Pi's bash tool.
//
// They stand as rules of bash after the file tool rules, which matter more. The tool fallback
// benchmark shows no effect of the hints on those rules beyond its noise, in either order
// (`hints-v1-*` in docs/ops/tool-fallback-bench.md).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { warnIfForcedPromptHides } from "./forced-prompt.ts";

/** Rules appended to the usage rules of `bash`. */
export const BASH_HINTS = [
  "Each bash call starts fresh in the working directory, so don't `cd` there first.",
  "`head`/`tail` count lines, and CLI JSON is often a single line. Pick fields with `jq` instead.",
  "`rg`: add `--hidden` to include hidden dirs; on no match it exits 1 (`-c` prints nothing), so append `|| true` / `|| echo 0` where that's expected. `-h` prints help; omit filenames with `-I`.",
] as const;

/**
 * Register a `before_agent_start` hook that appends {@link BASH_HINTS} to Pi's rules of `bash`
 * (`systemPromptOptions.toolGuidelines`), so Pi renders them only while `bash` is declared.
 * Register it after the file tool rules, so those come first in the list.
 *
 * Records a warning Debug event when a forced prompt hides a rule.
 */
export function registerBashHints(pi: ExtensionAPI): void {
  pi.on("before_agent_start", (event, ctx) => {
    const options = event.systemPromptOptions;
    if (!options.selectedTools.includes("bash")) return;
    const rules = options.toolGuidelines.bash ?? [];
    options.toolGuidelines.bash = rules;
    for (const hint of BASH_HINTS) if (!rules.includes(hint)) rules.push(hint);
    if (options.hiddenTools.includes("bash")) return;
    warnIfForcedPromptHides(options, BASH_HINTS, {
      category: "bash-hints",
      cwd: ctx.cwd,
      data: { tools: ["bash"] },
    });
  });
}
