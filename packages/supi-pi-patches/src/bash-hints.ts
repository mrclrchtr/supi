// Bash hints — three habits that cost output tokens, calls, or a complete answer in Pi's bash
// tool. Measured one by one with Sonnet 5.5 and Haiku 5.5
// (docs/ops/tool-fallback-bench/bash-hints.md): the `cd` hint removes the leading `cd`, the `jq`
// hint moves Haiku from python3 to jq, and without the `rg` hint 3 of 96 runs missed files in
// hidden directories. Notes on rg's exit code, `-h`, and `-I` showed no benefit and were removed.
//
// They state facts about the tool and say nothing about which tool to choose: rules that kept
// file work out of bash cost more than they gained (`facts-v1` in
// docs/ops/tool-fallback-bench/generated-fixture.md).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { warnIfForcedPromptHides } from "./forced-prompt.ts";

/** Rules appended to the usage rules of `bash`. */
export const BASH_HINTS = [
  "Each bash call starts fresh in the working directory, so don't `cd` there first.",
  "`head`/`tail` count lines, and CLI JSON is often a single line. Pick fields with `jq` instead.",
  "`rg` skips hidden files and directories; add `--hidden` to search them.",
] as const;

/**
 * Register a `before_agent_start` hook that appends {@link BASH_HINTS} to Pi's rules of `bash`
 * (`systemPromptOptions.toolGuidelines`), so Pi renders them only while `bash` is declared.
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
