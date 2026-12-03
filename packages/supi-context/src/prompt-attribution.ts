// Attribute the system prompt and tool declarations the model received.
//
// Pi records the prompt and the tool loadout as system messages in the transcript: the first
// one carries every section and tool declaration, later ones patch sections by name and add or
// remove tools. Replaying them yields what the last request sent, including descriptions that
// `prepareLoadout` hooks (codemode) rewrote. This module attributes those texts to their
// sources instead of re-deriving them from the rendered prompt.

import {
  contentText,
  getCurrentSystemMessage,
  type SystemMessage,
  type Tool,
} from "@earendil-works/pi-ai";
import type { BuildSystemPromptOptions, ToolInfo } from "@earendil-works/pi-coding-agent";
import type {
  RecordedToolActivationCause,
  ToolActivationRecord,
} from "@mrclrchtr/supi-core/session";
import { estimateTextTokens } from "./utils.ts";

/** Source label for text that Pi itself generates or that a Pi built-in registers. */
export const PI_SOURCE = "pi";
/** Source label for text added through `systemPromptOptions` by an unidentified extension. */
export const EXTENSION_SOURCE = "extension";
/** Source label when the transcript does not reveal who contributed the text. */
export const UNKNOWN_SOURCE = "unknown";

/** Part name for a section's fixed framing and Pi-generated text not attributed to an item. */
export const BASE_PART = "(base)";
/** Part name for rule bullets from `promptGuidelines`, which carry no tool owner. */
export const CUSTOM_RULES_PART = "(custom rules)";
/** Section name for system messages superseded by later patches but still sent in place. */
export const EARLIER_SYSTEM_MESSAGES = "(earlier system messages)";
/** Section name for system-message `content`: a custom or forced prompt, or appended text. */
export const PROMPT_CONTENT = "(content)";
/** Section name for the prompt before the first request records a system message. */
export const UNSENT_PROMPT = "(not yet sent)";

/** Section names Pi's default prompt builder generates (`buildSystemPromptSections`). */
const PI_SECTION_NAMES = new Set([
  "preamble",
  "tools",
  "rules",
  "docs",
  "addendum",
  "project_context",
  "skills",
  "cwd",
]);

/** One attributed item within a prompt section, such as a tool's rules or a skill entry. */
export interface PromptPartInfo {
  name: string;
  tokens: number;
  source: string;
  /**
   * Package that declared the tool this part belongs to through `declareToolOwner()`; null for
   * parts that belong to no tool (skills, files, base text, custom rules) or to undeclared tools.
   */
  owner: string | null;
}

/** One system-prompt section as sent, with the source that set it and its attributed parts. */
export interface PromptSectionInfo {
  name: string;
  tokens: number;
  source: string;
  /** Package that declared the section through `declarePromptSection()`; null when undeclared. */
  owner: string | null;
  parts: PromptPartInfo[];
}

/**
 * Why a declared tool is active:
 * - `default`: SuPi recorded no decision; Pi's registration default or tool selection applies.
 * - `gated`: SuPi activated it; `causes` names each owner and the setting and scope behind it.
 * - `external`: SuPi last deactivated it (a gating setting in `causes` was off, or a runtime
 *   condition failed), and something else activated it again.
 */
export interface ToolActivationInfo {
  kind: "default" | "gated" | "external";
  causes: RecordedToolActivationCause[];
}

/** One tool declaration as sent, with the description after `prepareLoadout` changes. */
export interface ToolDeclarationInfo {
  name: string;
  tokens: number;
  source: string;
  /** Package that declared the tool through `declareToolOwner()`; null when undeclared. */
  owner: string | null;
  activation: ToolActivationInfo;
}

/** Ownership and activation facts that packages declare through supi-core registries. */
export interface PromptProvenance {
  sectionOwner(name: string): string | undefined;
  toolOwner(name: string): string | undefined;
  toolActivation(name: string): ToolActivationRecord | undefined;
}

const NO_PROVENANCE: PromptProvenance = {
  sectionOwner: () => undefined,
  toolOwner: () => undefined,
  toolActivation: () => undefined,
};

/** Report source and declared owner of a registered tool. */
interface ToolOrigin {
  source: string;
  owner: string | null;
}

const UNKNOWN_TOOL_ORIGIN: ToolOrigin = { source: UNKNOWN_SOURCE, owner: null };

/** Classify the activation of a tool that the model was declared, from SuPi's last decision. */
export function toolActivationInfo(record: ToolActivationRecord | undefined): ToolActivationInfo {
  if (!record) return { kind: "default", causes: [] };
  return { kind: record.active ? "gated" : "external", causes: record.causes };
}

/** Owner and activation of one declared tool. */
export function toolProvenance(
  name: string,
  provenance: PromptProvenance = NO_PROVENANCE,
): Pick<ToolDeclarationInfo, "owner" | "activation"> {
  return {
    owner: provenance.toolOwner(name) ?? null,
    activation: toolActivationInfo(provenance.toolActivation(name)),
  };
}

/** An instruction or context file in the `project_context` section. */
export interface ContextFileInfo {
  path: string;
  tokens: number;
  lines: number;
  kind: "instruction" | "context";
}

export interface PromptAttribution {
  sections: PromptSectionInfo[];
  toolDeclarations: ToolDeclarationInfo[];
  contextFiles: ContextFileInfo[];
}

export interface PromptAttributionInput {
  /** Session-context messages of the active branch, including system messages. */
  messages: readonly { role: string }[];
  /** Options of the last `before_agent_start`, if seen since the session started. */
  options: BuildSystemPromptOptions | undefined;
  /** Registered tools with their `sourceInfo`. */
  tools: readonly ToolInfo[];
  /** Whether the model receives later system messages in place instead of folded. */
  midConversationSystemMessages: boolean;
  /** Declared owners and SuPi activation decisions; none when omitted. */
  provenance?: PromptProvenance;
}

/** Map Pi `sourceInfo.source` to a report label: built-ins become {@link PI_SOURCE}. */
export function sourceLabel(sourceInfo: { source: string } | undefined): string {
  if (!sourceInfo) return UNKNOWN_SOURCE;
  return sourceInfo.source === "builtin" ? PI_SOURCE : sourceInfo.source;
}

function isSystemMessage(message: { role: string }): message is SystemMessage {
  return message.role === "system";
}

function estimateDeclaration(tool: Tool): number {
  return estimateTextTokens(JSON.stringify(tool));
}

function estimateSystemMessage(message: SystemMessage, hidden: ReadonlySet<string>): number {
  const sections = Object.values(message.sections ?? {}).reduce(
    (total, text) => total + (text ? estimateTextTokens(text) : 0),
    0,
  );
  const tools = (message.toolsAdded ?? [])
    .filter((tool) => !hidden.has(tool.name))
    .reduce((total, tool) => total + estimateDeclaration(tool), 0);
  return estimateTextTokens(contentText(message.content)) + sections + tools;
}

/**
 * Make `parts` sum to `sectionTokens`: a positive rest becomes the {@link BASE_PART} part;
 * a negative one, from per-part rounding, is taken from the largest part.
 */
export function balanceParts(
  parts: PromptPartInfo[],
  sectionTokens: number,
  baseSource: string,
): PromptPartInfo[] {
  if (parts.length === 0) return [];
  const sorted = [...parts].sort((a, b) => b.tokens - a.tokens);
  const rest = sectionTokens - sorted.reduce((total, part) => total + part.tokens, 0);
  if (rest > 0) {
    return [...sorted, { name: BASE_PART, tokens: rest, source: baseSource, owner: null }];
  }
  if (rest < 0) sorted[0] = { ...sorted[0], tokens: Math.max(0, sorted[0].tokens + rest) };
  return sorted;
}

/**
 * Attribute rule bullets the way Pi's `buildRules` adds them: each declared tool's
 * guidelines in tool order, then `promptGuidelines`, deduplicated by first owner.
 * Pi's own default rules and the section framing remain in the base part.
 */
function attributeRules(
  text: string,
  options: BuildSystemPromptOptions | undefined,
  toolOrigins: ReadonlyMap<string, ToolOrigin>,
): PromptPartInfo[] {
  if (!options) return [];
  const hidden = new Set(options.hiddenTools ?? []);
  const declared = (options.selectedTools ?? []).filter((name) => !hidden.has(name));
  const seen = new Set<string>();
  const parts = new Map<string, PromptPartInfo>();
  const add = (rule: string, name: string, origin: ToolOrigin) => {
    const normalized = rule.trim();
    if (!normalized || seen.has(normalized) || !text.includes(`- ${normalized}`)) return;
    seen.add(normalized);
    const part = parts.get(name) ?? { name, tokens: 0, ...origin };
    part.tokens += estimateTextTokens(`- ${normalized}\n`);
    parts.set(name, part);
  };
  for (const name of declared) {
    for (const rule of options.toolGuidelines?.[name] ?? []) {
      add(rule, name, toolOrigins.get(name) ?? UNKNOWN_TOOL_ORIGIN);
    }
  }
  for (const rule of options.promptGuidelines ?? []) {
    add(rule, CUSTOM_RULES_PART, { source: EXTENSION_SOURCE, owner: null });
  }
  return [...parts.values()];
}

/** Attribute each `- name: snippet` line of the tools section to its tool. */
function attributeToolSnippets(
  text: string,
  toolOrigins: ReadonlyMap<string, ToolOrigin>,
): PromptPartInfo[] {
  const parts: PromptPartInfo[] = [];
  for (const match of text.matchAll(/^- ([^\s:]+): .*$/gm)) {
    const name = match[1];
    const origin = toolOrigins.get(name);
    if (!origin) continue;
    parts.push({ name, tokens: estimateTextTokens(`${match[0]}\n`), ...origin });
  }
  return parts;
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Attribute each `<skill>` entry of the skills section, which lists only model-visible skills. */
function attributeSkills(
  text: string,
  options: BuildSystemPromptOptions | undefined,
): PromptPartInfo[] {
  const sources = new Map(
    (options?.skills ?? []).map((skill) => [skill.name, sourceLabel(skill.sourceInfo)]),
  );
  const parts: PromptPartInfo[] = [];
  for (const match of text.matchAll(/<skill>\s*<name>([\s\S]*?)<\/name>[\s\S]*?<\/skill>/g)) {
    const name = unescapeXml(match[1].trim());
    parts.push({
      name,
      tokens: estimateTextTokens(match[0]),
      source: sources.get(name) ?? UNKNOWN_SOURCE,
      owner: null,
    });
  }
  return parts;
}

const INSTRUCTION_FILE_PATTERN = /^(AGENTS|CLAUDE|\.claude\.local)\.md$/i;

function isInstructionFile(path: string): boolean {
  const basename = path.replace(/\\/g, "/").split("/").pop() ?? "";
  return INSTRUCTION_FILE_PATTERN.test(basename);
}

/**
 * Split the project_context section at each `<project_instructions path="…">` opener. A file
 * runs to the last closing tag before the next opener, so file content that quotes the closing
 * tag does not cut the file short.
 */
export function parseProjectContextFiles(text: string): ContextFileInfo[] {
  const opener = '<project_instructions path="';
  const closer = "</project_instructions>";
  const files: ContextFileInfo[] = [];
  let start = text.indexOf(opener);
  while (start >= 0) {
    const next = text.indexOf(opener, start + opener.length);
    const chunk = text.slice(start, next >= 0 ? next : text.length);
    const pathEnd = chunk.indexOf('">');
    const end = chunk.lastIndexOf(closer);
    if (pathEnd > 0 && end > pathEnd) {
      const path = chunk.slice(opener.length, pathEnd);
      const content = chunk
        .slice(pathEnd + 2, end)
        .replace(/^\n/, "")
        .replace(/\n$/, "");
      files.push({
        path,
        tokens: estimateTextTokens(chunk.slice(0, end + closer.length)),
        lines: content.split("\n").length,
        kind: isInstructionFile(path) ? "instruction" : "context",
      });
    }
    start = next;
  }
  return files;
}

function attributeSection(
  name: string,
  text: string,
  options: BuildSystemPromptOptions | undefined,
  toolOrigins: ReadonlyMap<string, ToolOrigin>,
): { section: Omit<PromptSectionInfo, "owner">; files: ContextFileInfo[] } {
  const tokens = estimateTextTokens(text);
  const source = PI_SECTION_NAMES.has(name) ? PI_SOURCE : EXTENSION_SOURCE;
  let files: ContextFileInfo[] = [];
  let parts: PromptPartInfo[] = [];
  if (name === "rules") parts = attributeRules(text, options, toolOrigins);
  else if (name === "tools") parts = attributeToolSnippets(text, toolOrigins);
  else if (name === "skills") parts = attributeSkills(text, options);
  else if (name === "project_context") {
    files = parseProjectContextFiles(text);
    parts = files.map((file) => ({
      name: file.path,
      tokens: file.tokens,
      source: PI_SOURCE,
      owner: null,
    }));
  }
  return {
    section: { name, tokens, source, parts: balanceParts(parts, tokens, PI_SOURCE) },
    files,
  };
}

/**
 * Attribute the current system prompt and tool declarations replayed from the transcript.
 * Hidden declarations (`systemPromptOptions.hiddenTools`) are left out because requests omit
 * them. Returns undefined before the first request records a system message.
 */
export function attributeSystemPrompt(
  input: PromptAttributionInput,
): PromptAttribution | undefined {
  const current = getCurrentSystemMessage(input.messages);
  if (!current) return undefined;

  const provenance = input.provenance ?? NO_PROVENANCE;
  const toolOrigins = new Map<string, ToolOrigin>(
    input.tools.map((tool) => [
      tool.name,
      { source: sourceLabel(tool.sourceInfo), owner: provenance.toolOwner(tool.name) ?? null },
    ]),
  );
  const hidden = new Set(input.options?.hiddenTools ?? []);
  const sections: PromptSectionInfo[] = [];
  const contextFiles: ContextFileInfo[] = [];

  const content = contentText(current.content);
  if (content.length > 0) {
    sections.push({
      name: PROMPT_CONTENT,
      tokens: estimateTextTokens(content),
      source: UNKNOWN_SOURCE,
      owner: null,
      parts: [],
    });
  }
  for (const [name, text] of Object.entries(current.sections ?? {})) {
    if (!text) continue;
    const { section, files } = attributeSection(name, text, input.options, toolOrigins);
    sections.push({ ...section, owner: provenance.sectionOwner(name) ?? null });
    contextFiles.push(...files);
  }

  const declared = (current.toolsAdded ?? []).filter((tool) => !hidden.has(tool.name));
  const toolDeclarations = declared
    .map((tool) => ({
      name: tool.name,
      tokens: estimateDeclaration(tool),
      source: toolOrigins.get(tool.name)?.source ?? UNKNOWN_SOURCE,
      ...toolProvenance(tool.name, provenance),
    }))
    .sort((a, b) => b.tokens - a.tokens);

  const systemMessages = input.messages.filter(isSystemMessage);
  if (input.midConversationSystemMessages && systemMessages.length > 1) {
    const sent = systemMessages.reduce(
      (total, message) => total + estimateSystemMessage(message, hidden),
      0,
    );
    const currentTokens =
      sections.reduce((total, section) => total + section.tokens, 0) +
      toolDeclarations.reduce((total, tool) => total + tool.tokens, 0);
    const earlier = sent - currentTokens;
    if (earlier > 0) {
      sections.push({
        name: EARLIER_SYSTEM_MESSAGES,
        tokens: earlier,
        source: PI_SOURCE,
        owner: null,
        parts: [],
      });
    }
  }

  return { sections, toolDeclarations, contextFiles };
}
