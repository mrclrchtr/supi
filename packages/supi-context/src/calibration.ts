// Calibrate chars/4 estimates against the provider's measured token count.
//
// Pi estimates tokens as characters / 4. Real tokenizers differ by model and content; the
// tokenizer of Claude Opus 4.7 and later counts about 60–70 % more tokens on SuPi sessions.
// Each assistant message carries the provider's measured input for the request that produced
// it, so the ratio of that measurement to the estimate of the same prefix calibrates every
// estimate without a tokenizer dependency.

import {
  BASE_PART,
  balanceParts,
  PI_SOURCE,
  type PromptPartInfo,
  type PromptSectionInfo,
  type ToolDeclarationInfo,
} from "./prompt-attribution.ts";

interface UsageLike {
  input?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

interface MessageLike {
  role: string;
  usage?: UsageLike;
  stopReason?: string;
}

function measuredInput(message: MessageLike): number {
  if (message.role !== "assistant" || !message.usage) return 0;
  if (message.stopReason === "aborted" || message.stopReason === "error") return 0;
  const { input = 0, cacheRead = 0, cacheWrite = 0 } = message.usage;
  return input + cacheRead + cacheWrite;
}

/**
 * Ratio of the measured input of the latest valid request to the estimate of the messages it
 * sent. Call it only while Pi reports a measured context total: after a compaction, the kept
 * messages carry usage of the pre-compaction context, and Pi reports no total until a request
 * after the compaction succeeds, which is then the latest valid one. Returns null without a
 * measured request.
 *
 * @param estimatePrefix Estimated tokens of the system prompt and tools as of the first
 * `count` messages plus those messages.
 */
export function measureCalibrationFactor(
  messages: readonly MessageLike[],
  estimatePrefix: (count: number) => number,
): number | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const measured = measuredInput(messages[index]);
    if (measured <= 0) continue;
    const estimate = estimatePrefix(index);
    return estimate > 0 ? measured / estimate : null;
  }
  return null;
}

function scale(tokens: number, factor: number): number {
  return Math.round(tokens * factor);
}

function calibrateParts(
  parts: PromptPartInfo[],
  sectionTokens: number,
  factor: number,
): PromptPartInfo[] {
  const items = parts
    .filter((part) => part.name !== BASE_PART)
    .map((part) => ({ ...part, tokens: scale(part.tokens, factor) }));
  const base = parts.find((part) => part.name === BASE_PART);
  return balanceParts(items, sectionTokens, base?.source ?? PI_SOURCE);
}

/** Multiply section, part, and declaration estimates by `factor`. */
export function calibratePrompt(
  sections: PromptSectionInfo[],
  toolDeclarations: ToolDeclarationInfo[],
  factor: number,
): { sections: PromptSectionInfo[]; toolDeclarations: ToolDeclarationInfo[] } {
  return {
    sections: sections.map((section) => {
      const tokens = scale(section.tokens, factor);
      return { ...section, tokens, parts: calibrateParts(section.parts, tokens, factor) };
    }),
    toolDeclarations: toolDeclarations.map((tool) => ({
      ...tool,
      tokens: scale(tool.tokens, factor),
    })),
  };
}

/** Multiply every numeric field of `record` by `factor`. */
export function calibrateRecord<T extends { [K in keyof T]: number }>(
  record: T,
  factor: number,
): T {
  return Object.fromEntries(
    Object.entries<number>(record).map(([key, value]) => [key, scale(value, factor)]),
  ) as T;
}
