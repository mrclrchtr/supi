// Codemode direct tools — names the declared tools that codemode scripts cannot call.
//
// Pi's codemode scripts reach only tools that Pi lists as callable; a tool with `model-only`
// exposure is declared to the model but missing from `tools`, so a script that calls it fails
// with `tools.<name> is not a function`. Pi says nothing about this in its prompt. Before this
// patch, every SuPi model-only tool repeated "<name> is unavailable inside codemode" in its own
// description, also in sessions without codemode. One rule on `codemode` covers every extension's
// model-only tools and appears only while `codemode` is declared.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { warnIfForcedPromptHides } from "./forced-prompt.ts";

const CODEMODE_TOOL_NAME = "codemode";

/** Rule appended to the rules of `codemode` for the given declared model-only tools. */
export function codemodeDirectToolsRule(toolNames: readonly string[]): string {
  const names = toolNames.map((name) => `\`${name}\``);
  const list =
    names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
  const verb = names.length > 1 ? "are" : "is";
  return `${list} ${verb} not callable from codemode scripts; call ${names.length > 1 ? "them" : "it"} directly.`;
}

/**
 * Register a `before_agent_start` hook that appends {@link codemodeDirectToolsRule} to Pi's rules
 * of `codemode` (`systemPromptOptions.toolGuidelines`) while `codemode` is declared and at least
 * one declared tool has `model-only` exposure. The tool list follows the declared tool order, so
 * the rule stays the same while the active tools do.
 *
 * Records a warning Debug event when a forced prompt hides the rule.
 */
export function registerCodemodeDirectTools(pi: ExtensionAPI): void {
  pi.on("before_agent_start", (event, ctx) => {
    const options = event.systemPromptOptions;
    const declared = options.selectedTools.filter((name) => !options.hiddenTools.includes(name));
    if (!declared.includes(CODEMODE_TOOL_NAME)) return;
    const modelOnly = new Set(
      pi
        .getAllTools()
        // Tools that reach other tools (`codemode` itself, `tool_search`) orchestrate scripts;
        // nobody calls them from one.
        .filter((tool) => tool.exposure === "model-only" && tool.reachesTools === undefined)
        .map((tool) => tool.name),
    );
    const direct = declared.filter((name) => modelOnly.has(name));
    if (direct.length === 0) return;
    const rule = codemodeDirectToolsRule(direct);
    const rules = options.toolGuidelines[CODEMODE_TOOL_NAME] ?? [];
    options.toolGuidelines[CODEMODE_TOOL_NAME] = rules;
    if (!rules.includes(rule)) rules.push(rule);
    warnIfForcedPromptHides(options, [rule], {
      category: "codemode-direct-tools",
      cwd: ctx.cwd,
      data: { tools: direct },
    });
  });
}
