// File tool rules — name the two situations in which models bypass `read` and `edit` through bash.
//
// Pi's own rules say which tool to use ("Use read to examine files instead of cat or sed."), but
// models still chain `cat`/`sed -n`/`head` in one bash call to view several files at once, and
// rebuild `edit` with `sed -i` or a replace script (measurements: mrclrchtr/supi#705).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { warnIfForcedPromptHides } from "./forced-prompt.ts";

/** Rule appended to the usage rules of each file tool while bash is active too. */
export const FILE_TOOL_RULES = {
  read: "To view several files or ranges, issue one read call per file or range in the same turn instead of one bash call that chains cat, sed -n, head, or tail.",
  edit: "Change existing files with edit instead of sed -i, perl -pi, or a Python or Node replace script. Use a script only for the same mechanical change across many files.",
} as const;

/**
 * Register a `before_agent_start` hook that appends {@link FILE_TOOL_RULES} to Pi's per-tool
 * rules (`systemPromptOptions.toolGuidelines`). Pi renders a tool's rules only while the tool is
 * declared, so each rule follows its tool; without bash there is nothing to bypass the tool with
 * and no rule is added. Pi's own rules stay in place. Handlers that copy `toolGuidelines`
 * elsewhere, such as the `<tool_rules>` section of Agent Runs with their own prompt, must run
 * after this hook.
 *
 * Records a warning Debug event when a forced prompt hides a rule.
 */
export function registerFileToolRules(pi: ExtensionAPI): void {
  pi.on("before_agent_start", (event, ctx) => {
    const options = event.systemPromptOptions;
    if (!options.selectedTools.includes("bash")) return;
    const visible: string[] = [];
    for (const [tool, rule] of Object.entries(FILE_TOOL_RULES)) {
      if (!options.selectedTools.includes(tool)) continue;
      const rules = options.toolGuidelines[tool] ?? [];
      options.toolGuidelines[tool] = rules;
      if (!rules.includes(rule)) rules.push(rule);
      if (!options.hiddenTools.includes(tool)) visible.push(rule);
    }
    warnIfForcedPromptHides(options, visible, {
      category: "file-tool-rules",
      cwd: ctx.cwd,
      data: {
        tools: Object.keys(FILE_TOOL_RULES).filter((tool) => options.selectedTools.includes(tool)),
      },
    });
  });
}
