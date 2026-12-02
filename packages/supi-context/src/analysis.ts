import { dirname, resolve } from "node:path";
import { getCurrentSystemMessage } from "@earendil-works/pi-ai";
import {
  type BuildSystemPromptOptions,
  buildSessionContext,
  type ExtensionAPI,
  type ExtensionContext,
  estimateTokens,
  getLatestCompactionEntry,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  getPromptSectionOwner,
  getRegisteredContextProviders,
  getToolOwner,
} from "@mrclrchtr/supi-core/context";
import { getToolActivation } from "@mrclrchtr/supi-core/session";

import { calibratePrompt, calibrateRecord, measureCalibrationFactor } from "./calibration.ts";
import {
  analyzeContextCapacity,
  type ContextPressureSnapshot,
  createContextPressureSnapshot,
} from "./capacity.ts";
import {
  attributeSystemPrompt,
  type ContextFileInfo,
  PI_SOURCE,
  type PromptProvenance,
  type PromptSectionInfo,
  sourceLabel,
  type ToolDeclarationInfo,
  toolProvenance,
  UNSENT_PROMPT,
} from "./prompt-attribution.ts";

import { estimateTextTokens } from "./utils.ts";

/** Owners and activation decisions declared through the supi-core registries. */
const REGISTERED_PROVENANCE: PromptProvenance = {
  sectionOwner: getPromptSectionOwner,
  toolOwner: getToolOwner,
  toolActivation: getToolActivation,
};

type AgentMessage = Parameters<typeof estimateTokens>[0];

/**
 * Calibrated token estimates per attribution category. `unattributed` is the measured total
 * minus the sum of all estimates: provider overhead plus the remaining estimation error. It is negative when the
 * estimates exceed the measurement, and zero when no measurement exists.
 */
export interface CategoryTokens {
  systemPrompt: number;
  toolDeclarations: number;
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  toolResults: number;
  otherMessages: number;
  unattributed: number;
}

/** A project_context file with where it was loaded from. */
export interface ContextFileReport extends ContextFileInfo {
  origin: "global" | "project";
}

export interface InjectedFileInfo {
  file: string;
  turn: number;
  tokens: number;
  lines: number;
}

export interface ContextProviderSection {
  id: string;
  label: string;
  data: Record<string, string | number>;
}

export interface ContextAnalysis extends ContextPressureSnapshot {
  /**
   * Measured input of the latest request divided by the chars/4 estimate of what it sent.
   * Every estimate is multiplied by it; null (estimates unchanged) before a measured request.
   */
  calibrationFactor: number | null;
  /** Sum of all calibrated category estimates before comparing with the measured total. */
  estimatedTokens: number;
  categories: CategoryTokens;
  promptSections: PromptSectionInfo[];
  toolDeclarations: ToolDeclarationInfo[];
  contextFiles: ContextFileReport[];
  injectedFiles: InjectedFileInfo[];
  providerSections: ContextProviderSection[];
}

function estimateAssistantMessage(msg: Extract<AgentMessage, { role: "assistant" }>): {
  text: number;
  toolCalls: number;
} {
  if (!Array.isArray(msg.content)) {
    return { text: 0, toolCalls: 0 };
  }
  let textChars = 0;
  let toolChars = 0;
  for (const block of msg.content) {
    if (block.type === "text") {
      textChars += block.text.length;
    } else if (block.type === "thinking") {
      textChars += block.thinking.length;
    } else if (block.type === "toolCall") {
      toolChars += block.name.length + JSON.stringify(block.arguments).length;
    }
  }
  return { text: Math.ceil(textChars / 4), toolCalls: Math.ceil(toolChars / 4) };
}

function emptyCategories(): CategoryTokens {
  return {
    systemPrompt: 0,
    toolDeclarations: 0,
    userMessages: 0,
    assistantMessages: 0,
    toolCalls: 0,
    toolResults: 0,
    otherMessages: 0,
    unattributed: 0,
  };
}

/** Bucket conversation messages. System messages are attributed by `attributeSystemPrompt`. */
function computeMessageCategories(messages: AgentMessage[]): CategoryTokens {
  const categories = emptyCategories();
  for (const msg of messages) {
    if (msg.role === "system") continue;
    if (msg.role === "user") {
      categories.userMessages += estimateTokens(msg);
    } else if (msg.role === "assistant") {
      const est = estimateAssistantMessage(msg);
      categories.assistantMessages += est.text;
      categories.toolCalls += est.toolCalls;
    } else if (msg.role === "toolResult") {
      categories.toolResults += estimateTokens(msg);
    } else {
      categories.otherMessages += estimateTokens(msg);
    }
  }
  return categories;
}

type CurrentContextUsage = ReturnType<ExtensionContext["getContextUsage"]>;

function hasMeasuredTokens(tokens: number | null | undefined): tokens is number {
  return typeof tokens === "number" && tokens > 0;
}

function getApproximationNote(contextUsage: CurrentContextUsage): string | null {
  if (contextUsage === undefined) return "Approximate (no usage data available)";
  return hasMeasuredTokens(contextUsage.tokens)
    ? null
    : "Token count pending — send a message to refresh";
}

/**
 * Collect data from registered context providers.
 */
function collectProviderData(): ContextProviderSection[] {
  const sections: ContextProviderSection[] = [];
  for (const provider of getRegisteredContextProviders()) {
    const data = provider.getData();
    if (data) {
      sections.push({ id: provider.id, label: provider.label, data });
    }
  }
  return sections;
}

function determineOrigin(filePath: string, cwd: string): "global" | "project" {
  const resolvedPath = resolve(cwd, filePath);
  const fileDir = dirname(resolvedPath);
  let current = cwd;
  const root = resolve("/");
  while (true) {
    if (fileDir === current) return "project";
    if (current === root) break;
    const parent = resolve(current, "..");
    if (parent === current) break;
    current = parent;
  }
  return "global";
}

function hasCompactionOnActiveBranch(
  branch: ReturnType<ExtensionContext["sessionManager"]["getBranch"]>,
): boolean {
  return getLatestCompactionEntry(branch) !== null;
}

export function extractInjectedContextFiles(messages: AgentMessage[]): InjectedFileInfo[] {
  const regex =
    /<extension-context source="supi-claude-md" file="([^"]+)" turn="(\d+)">([\s\S]*?)<\/extension-context>/g;
  const seen = new Map<string, InjectedFileInfo>();

  for (const msg of messages) {
    if (msg.role !== "toolResult") continue;
    const content =
      typeof msg.content === "string"
        ? msg.content
        : msg.content
            .map((b: { type: string; text?: string }) => (b.type === "text" ? b.text : ""))
            .join("");
    let match = regex.exec(content);
    while (match !== null) {
      const file = match[1];
      const turn = Number.parseInt(match[2], 10);
      const innerContent = match[3];
      const key = `${file}::${turn}`;
      if (!seen.has(key)) {
        seen.set(key, {
          file,
          turn,
          tokens: estimateTextTokens(innerContent),
          lines: innerContent.split("\n").length,
        });
      }
      match = regex.exec(content);
    }
  }

  return Array.from(seen.values()).sort((a, b) => a.turn - b.turn || a.file.localeCompare(b.file));
}

interface ContextFallback {
  messages: AgentMessage[];
  systemPromptText: string;
}

interface CapacityObservation {
  branch: ReturnType<ExtensionContext["sessionManager"]["getBranch"]>;
  contextUsage: CurrentContextUsage;
  snapshot: ContextPressureSnapshot;
  fallback?: ContextFallback;
}

/**
 * Estimate the whole context like a collapsed request: the current system message once, then
 * the conversation. The prompt text counts only until a system message records it.
 */
function estimateContextTokens(fallback: ContextFallback): number {
  const system = getCurrentSystemMessage(fallback.messages);
  const prompt = system ? estimateTokens(system) : estimateTextTokens(fallback.systemPromptText);
  return fallback.messages.reduce(
    (total, message) => (message.role === "system" ? total : total + estimateTokens(message)),
    prompt,
  );
}

function collectContextFallback(
  ctx: ExtensionContext,
  branch: ReturnType<ExtensionContext["sessionManager"]["getBranch"]>,
): ContextFallback {
  return {
    messages: buildSessionContext(branch).messages,
    systemPromptText: ctx.getSystemPrompt(),
  };
}

/**
 * Observe the small shared capacity seam. It only walks messages when Pi has
 * no measured usage total and an aggregate estimate is genuinely necessary.
 */
function observeCapacity(ctx: ExtensionContext): CapacityObservation {
  const branch = ctx.sessionManager.getBranch();
  const contextUsage = ctx.getContextUsage();
  let fallback: ContextFallback | undefined;
  let usedTokens: number;
  if (hasMeasuredTokens(contextUsage?.tokens)) {
    usedTokens = contextUsage.tokens;
  } else {
    fallback = collectContextFallback(ctx, branch);
    usedTokens = estimateContextTokens(fallback);
  }
  const settings = SettingsManager.create(ctx.cwd, undefined, {
    projectTrusted: ctx.isProjectTrusted(),
  });
  const capacity = analyzeContextCapacity({
    contextWindow: contextUsage?.contextWindow ?? null,
    usedTokens,
    compactionEnabled: settings.getCompactionEnabled(),
    configuredReserveTokens: settings.getCompactionReserveTokens(),
    compacted: hasCompactionOnActiveBranch(branch),
    approximationNote: getApproximationNote(contextUsage),
  });

  return {
    branch,
    contextUsage,
    fallback,
    snapshot: createContextPressureSnapshot(
      ctx.model?.name ?? ctx.model?.id ?? "No model selected",
      capacity,
    ),
  };
}

/** Return a constant-shape Context Pressure Snapshot without diagnostic attribution. */
export function analyzeContextPressure(ctx: ExtensionContext): ContextPressureSnapshot {
  return observeCapacity(ctx).snapshot;
}

function supportsMidConversationSystemMessages(ctx: ExtensionContext): boolean {
  const compat = ctx.model?.compat as { supportsMidConvoSystemMessages?: boolean } | undefined;
  return compat?.supportsMidConvoSystemMessages === true;
}

/** Before the first request: the prompt as one unsent section and the active registered tools. */
function attributeUnsentPrompt(
  pi: ExtensionAPI,
  systemPromptText: string,
): { sections: PromptSectionInfo[]; toolDeclarations: ToolDeclarationInfo[] } {
  const active = new Set(pi.getActiveTools());
  const toolDeclarations = pi
    .getAllTools()
    .filter((tool) => active.has(tool.name))
    .map((tool) => ({
      name: tool.name,
      tokens: estimateTextTokens(
        JSON.stringify({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        }),
      ),
      source: sourceLabel(tool.sourceInfo),
      ...toolProvenance(tool.name, REGISTERED_PROVENANCE),
    }))
    .sort((a, b) => b.tokens - a.tokens);
  const tokens = estimateTextTokens(systemPromptText);
  const sections =
    tokens > 0 ? [{ name: UNSENT_PROMPT, tokens, source: PI_SOURCE, owner: null, parts: [] }] : [];
  return { sections, toolDeclarations };
}

function sumTokens(items: readonly { tokens: number }[]): number {
  return items.reduce((total, item) => total + item.tokens, 0);
}

function sumCategories(categories: CategoryTokens): number {
  return Object.values(categories).reduce((total, value) => total + value, 0);
}

/** Compose a full Context Usage Report from shared capacity and diagnostic attribution. */
export function analyzeContext(
  ctx: ExtensionContext,
  pi: ExtensionAPI,
  cachedOptions: BuildSystemPromptOptions | undefined,
): ContextAnalysis {
  const capacity = observeCapacity(ctx);
  const { messages, systemPromptText } =
    capacity.fallback ?? collectContextFallback(ctx, capacity.branch);
  const attribute = (prefix: AgentMessage[]) =>
    attributeSystemPrompt({
      messages: prefix,
      options: cachedOptions,
      tools: pi.getAllTools(),
      midConversationSystemMessages: supportsMidConversationSystemMessages(ctx),
      provenance: REGISTERED_PROVENANCE,
    });
  const attributed = attribute(messages) ?? {
    ...attributeUnsentPrompt(pi, systemPromptText),
    contextFiles: [],
  };

  const measured = capacity.contextUsage?.tokens;
  const factor = hasMeasuredTokens(measured)
    ? measureCalibrationFactor(messages as readonly { role: string }[], (count) => {
        const prefix = messages.slice(0, count);
        const prompt = attribute(prefix);
        const promptTokens = prompt
          ? sumTokens(prompt.sections) + sumTokens(prompt.toolDeclarations)
          : 0;
        return promptTokens + sumCategories(computeMessageCategories(prefix));
      })
    : null;
  const calibrate = factor ?? 1;
  const prompt = calibratePrompt(attributed.sections, attributed.toolDeclarations, calibrate);
  const categories = calibrateRecord(computeMessageCategories(messages), calibrate);
  categories.systemPrompt = sumTokens(prompt.sections);
  categories.toolDeclarations = sumTokens(prompt.toolDeclarations);
  const estimatedTokens = sumCategories(categories);
  categories.unattributed = hasMeasuredTokens(measured) ? measured - estimatedTokens : 0;

  return {
    ...capacity.snapshot,
    calibrationFactor: factor === null ? null : Math.round(factor * 100) / 100,
    estimatedTokens,
    categories,
    promptSections: prompt.sections,
    toolDeclarations: prompt.toolDeclarations,
    contextFiles: attributed.contextFiles.map((file) => ({
      ...file,
      tokens: Math.round(file.tokens * calibrate),
      origin: determineOrigin(file.path, ctx.cwd),
    })),
    injectedFiles: extractInjectedContextFiles(messages).map((file) => ({
      ...file,
      tokens: Math.round(file.tokens * calibrate),
    })),
    providerSections: collectProviderData(),
  };
}
