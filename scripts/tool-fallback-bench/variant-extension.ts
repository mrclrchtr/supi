// Pi extension that applies one benchmark variant. The runner passes the variant as JSON in
// TOOL_FALLBACK_BENCH_VARIANT, so a new wording needs no new extension file.

import type { BuildSystemPromptOptions, ExtensionAPI } from "@earendil-works/pi-coding-agent";

interface Variant {
  /** Rules appended to a tool's own rules; rendered only while that tool and bash are active. */
  toolGuidelines?: Record<string, string[]>;
  /** Rules that replace a tool's own rules. */
  replaceToolGuidelines?: Record<string, string[]>;
  /** Rules removed from a tool's rules, such as those of a package loaded with `--extension`. */
  removeToolGuidelines?: Record<string, string[]>;
  /** Rules appended to the end of the rules section. */
  promptGuidelines?: string[];
  /** One-line tool descriptions that replace Pi's in the tools section. */
  toolSnippets?: Record<string, string>;
  /** Literal replacements applied to the rendered rules section. */
  rulesReplacements?: Record<string, string>;
  /** Text placed before Pi's rendered system prompt; forces the complete prompt. */
  systemPromptPrefix?: string;
  /** Replaces the complete system prompt. */
  forceSystemPrompt?: string;
  /** Hidden message added next to the prompt that starts each run. */
  runMessage?: string;
  /** Add `runMessage` only to the first run of the session. */
  runMessageOnce?: boolean;
  /** Extra system prompt sections by tag name. */
  sections?: Record<string, string>;
  /** System prompt sections removed, such as one of a package loaded next to the variant. */
  removeSections?: string[];
  /** Notes appended to a bash result whose command matches `pattern` (a RegExp source). */
  bashResultNotes?: Array<{ pattern: string; flags?: string; note: string }>;
  /** Bash calls whose command matches `pattern` are blocked with `reason`. */
  bashBlocks?: Array<{ pattern: string; flags?: string; reason: string }>;
}

/** Append the rules that `current` does not contain yet. */
function appendRules(current: string[], rules: string[]): string[] {
  return [...current, ...rules.filter((rule) => !current.includes(rule))];
}

/** Override the rules section with Pi's rendered rules after literal replacements. */
function rewriteRules(
  systemPrompt: string,
  sections: Record<string, string>,
  replacements: Record<string, string> = {},
): void {
  const rendered = /<rules>\n([\s\S]*?)\n<\/rules>/.exec(systemPrompt)?.[1];
  if (!rendered || Object.keys(replacements).length === 0) return;
  let rules = rendered;
  for (const [from, to] of Object.entries(replacements)) rules = rules.replace(from, to);
  sections.rules = rules;
}

/** Apply the variant's rules, tool descriptions, and sections to the prompt options. */
function applyPromptOptions(options: BuildSystemPromptOptions, variant: Variant): void {
  for (const [tool, rules] of Object.entries(variant.replaceToolGuidelines ?? {})) {
    options.toolGuidelines[tool] = [...rules];
  }
  for (const [tool, rules] of Object.entries(variant.removeToolGuidelines ?? {})) {
    const kept = (options.toolGuidelines[tool] ?? []).filter((rule) => !rules.includes(rule));
    options.toolGuidelines[tool] = kept;
  }
  for (const [tool, rules] of Object.entries(variant.toolGuidelines ?? {})) {
    options.toolGuidelines[tool] = appendRules(options.toolGuidelines[tool] ?? [], rules);
  }
  options.promptGuidelines = appendRules(options.promptGuidelines, variant.promptGuidelines ?? []);
  Object.assign(options.toolSnippets, variant.toolSnippets ?? {});
  Object.assign(options.sections, variant.sections ?? {});
  for (const name of variant.removeSections ?? []) delete options.sections[name];
}

export default function benchVariant(pi: ExtensionAPI): void {
  const variant: Variant = JSON.parse(process.env.TOOL_FALLBACK_BENCH_VARIANT ?? "{}");
  let reminded = false;

  pi.on("before_agent_start", (event) => {
    const options = event.systemPromptOptions;
    if (!options.selectedTools.includes("bash")) return;
    applyPromptOptions(options, variant);
    rewriteRules(event.systemPrompt, options.sections, variant.rulesReplacements);
    const prefix = variant.systemPromptPrefix;
    const systemPrompt =
      variant.forceSystemPrompt ?? (prefix ? `${prefix}\n\n${event.systemPrompt}` : undefined);
    if (!variant.runMessage || (variant.runMessageOnce && reminded)) return { systemPrompt };
    reminded = true;
    return {
      systemPrompt,
      message: { customType: "tool-fallback-bench", content: variant.runMessage, display: false },
    };
  });

  const blocks = (variant.bashBlocks ?? []).map((entry) => ({
    pattern: new RegExp(entry.pattern, entry.flags),
    reason: entry.reason,
  }));
  pi.on("tool_call", (event) => {
    if (event.toolName !== "bash") return;
    const command = String((event.input as { command?: unknown }).command ?? "");
    const block = blocks.find((entry) => entry.pattern.test(command));
    if (block) return { block: true, reason: block.reason };
  });

  const notes = (variant.bashResultNotes ?? []).map((entry) => ({
    pattern: new RegExp(entry.pattern, entry.flags),
    note: entry.note,
  }));
  pi.on("tool_result", (event) => {
    if (event.toolName !== "bash") return;
    const command = String((event.input as { command?: unknown }).command ?? "");
    const matched = notes.filter((entry) => entry.pattern.test(command)).map((entry) => entry.note);
    if (matched.length === 0) return;
    return { content: [...event.content, { type: "text", text: `\n${matched.join("\n")}` }] };
  });
}
