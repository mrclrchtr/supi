// File tool rules — keep models from viewing and changing files through bash.
//
// Pi's own rules say which tool to use ("Use read to examine files instead of cat or sed."), but
// models still print files with `cat`/`sed -n`/`head` in bash and rebuild `edit` with `sed -i` or
// a replace script (mrclrchtr/supi#705). The wording and its place are measured, see
// docs/ops/tool-fallback-bench.md (`rules-v8-flat-scripts`): a preference has no effect, a flat
// prohibition works as a rule of bash, the tool it limits, and with codemode declared it needs
// the codemode rule next to it. Small changes to the wording lost most of the effect.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { warnIfForcedPromptHides } from "./forced-prompt.ts";

/** Rules appended to the usage rules of `bash` and `codemode`, by the file tools that are active. */
export const FILE_TOOL_RULES = {
  /** `bash` rule while `read` and `edit` are active. */
  bash: "Never run cat, head, tail, sed, or perl on a file of the repository in bash. View files only with read and change files only with edit.",
  /** Second `bash` rule while `read` and `edit` are active: keeps scripts for mechanical changes. */
  bashScriptException:
    "Only one replacement rule applied unchanged across many files may use a script.",
  /** `bash` rule while `read` is active and `edit` is not. */
  bashViewOnly:
    "Never run cat, head, tail, or sed on a file of the repository in bash. View files only with read.",
  /** `codemode` rule while `read` and `edit` are active. */
  codemode:
    "Scripts, in codemode or in bash, never view or change files of the repository: read and edit do that, called directly.",
} as const;

/** The rules to append per tool for the active tools; empty without `bash` or without `read`. */
function rulesFor(selectedTools: readonly string[]): Record<string, string[]> {
  const active = (tool: string) => selectedTools.includes(tool);
  if (!active("bash") || !active("read")) return {};
  if (!active("edit")) return { bash: [FILE_TOOL_RULES.bashViewOnly] };
  return {
    bash: [FILE_TOOL_RULES.bash, FILE_TOOL_RULES.bashScriptException],
    ...(active("codemode") ? { codemode: [FILE_TOOL_RULES.codemode] } : {}),
  };
}

/**
 * Register a `before_agent_start` hook that appends {@link FILE_TOOL_RULES} to Pi's per-tool
 * rules (`systemPromptOptions.toolGuidelines`). The rules belong to `bash` and `codemode`, so Pi
 * renders them only while that tool is declared; without `bash` there is nothing to bypass the
 * file tools with, and without `read` nothing to send the model to. Pi's own rules stay in place.
 * Handlers that copy `toolGuidelines` elsewhere, such as the `<tool_rules>` section of Agent Runs
 * with their own prompt, must run after this hook.
 *
 * Records a warning Debug event when a forced prompt hides a rule.
 */
export function registerFileToolRules(pi: ExtensionAPI): void {
  pi.on("before_agent_start", (event, ctx) => {
    const options = event.systemPromptOptions;
    const added = rulesFor(options.selectedTools);
    const visible: string[] = [];
    for (const [tool, toolRules] of Object.entries(added)) {
      const rules = options.toolGuidelines[tool] ?? [];
      options.toolGuidelines[tool] = rules;
      for (const rule of toolRules) if (!rules.includes(rule)) rules.push(rule);
      if (!options.hiddenTools.includes(tool)) visible.push(...toolRules);
    }
    warnIfForcedPromptHides(options, visible, {
      category: "file-tool-rules",
      cwd: ctx.cwd,
      data: { tools: Object.keys(added) },
    });
  });
}
