// Pi extension that applies one benchmark variant. The runner passes the variant as JSON in
// TOOL_FALLBACK_BENCH_VARIANT, so a new wording needs no new extension file.

import type {
  ExtensionAPI,
  NormalizedBuildSystemPromptOptions,
  ToolResultEvent,
} from "@earendil-works/pi-coding-agent";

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
  /** Text placed before the content of an existing section, such as one a package added. */
  sectionPrefixes?: Record<string, string>;
  /** System prompt sections removed, such as one of a package loaded next to the variant. */
  removeSections?: string[];
  /** Notes appended to a bash result whose command matches `pattern` (a RegExp source). */
  bashResultNotes?: Array<{ pattern: string; flags?: string; note: string }>;
  /**
   * Lines of a bash result longer than `maxChars` are cut there, and `note` follows the result
   * with `{count}` and `{max}` filled in.
   */
  bashLineLimit?: { maxChars: number; note: string };
  /** Bash calls whose command matches `pattern` are blocked with `reason`. */
  bashBlocks?: Array<{ pattern: string; flags?: string; reason: string }>;
  /**
   * Notes appended to a codemode result whose text matches `pattern` (a RegExp source); `{1}` in
   * `note` is filled with the first group, once per distinct match.
   */
  codemodeResultNotes?: Array<{ pattern: string; flags?: string; note: string }>;
  /** Read by model-only-tools.ts, not here: the stubs append their former codemode sentence. */
  modelOnlySentence?: boolean;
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

/** Prefix and remove sections that an extension loaded before the variant added. */
function editSections(sections: Record<string, string>, variant: Variant): void {
  for (const [name, prefix] of Object.entries(variant.sectionPrefixes ?? {})) {
    const content = sections[name];
    if (content !== undefined) sections[name] = `${prefix}\n\n${content}`;
  }
  for (const name of variant.removeSections ?? []) delete sections[name];
}

/** Apply the variant's rules, tool descriptions, and sections to the prompt options. */
function applyPromptOptions(options: NormalizedBuildSystemPromptOptions, variant: Variant): void {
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
  editSections(options.sections, variant);
}

/** Cut every line of `text` at `maxChars` and count the lines that were cut. */
export function limitLines(text: string, maxChars: number): { text: string; cut: number } {
  let cut = 0;
  const lines = text.split("\n").map((line) => {
    if (line.length <= maxChars) return line;
    cut++;
    return `${line.slice(0, maxChars)} … [+${line.length - maxChars} characters]`;
  });
  return { text: lines.join("\n"), cut };
}

type ResultContent = ToolResultEvent["content"];

/** Append the notes whose pattern matches the text of a codemode result. */
function noteCodemodeResult(
  content: ResultContent,
  notes: NonNullable<Variant["codemodeResultNotes"]>,
): { content: ResultContent } | undefined {
  const resultText = content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
  const added = new Set<string>();
  for (const entry of notes) {
    const flags = entry.flags?.includes("g") ? entry.flags : `${entry.flags ?? ""}g`;
    for (const match of resultText.matchAll(new RegExp(entry.pattern, flags))) {
      added.add(entry.note.replace("{1}", match[1] ?? ""));
    }
  }
  if (added.size === 0) return;
  return { content: [...content, { type: "text", text: `\n${[...added].join("\n")}` }] };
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
  const lineLimit = variant.bashLineLimit;
  const codemodeNotes = variant.codemodeResultNotes ?? [];
  pi.on("tool_result", (event) => {
    if (event.toolName === "codemode") return noteCodemodeResult(event.content, codemodeNotes);
    if (event.toolName !== "bash") return;
    const command = String((event.input as { command?: unknown }).command ?? "");
    const matched = notes.filter((entry) => entry.pattern.test(command)).map((entry) => entry.note);
    let cut = 0;
    const content = event.content.map((block) => {
      if (!lineLimit || block.type !== "text") return block;
      const limited = limitLines(block.text, lineLimit.maxChars);
      cut += limited.cut;
      return { ...block, text: limited.text };
    });
    if (lineLimit && cut > 0) {
      const filled = lineLimit.note
        .replace("{count}", String(cut))
        .replace("{max}", String(lineLimit.maxChars));
      matched.push(filled);
    }
    if (matched.length === 0) return;
    return { content: [...content, { type: "text", text: `\n${matched.join("\n")}` }] };
  });
}
