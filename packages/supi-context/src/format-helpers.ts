import type { ReportColor } from "@mrclrchtr/supi-core/report";
import type { CategoryTokens, ContextAnalysis } from "./analysis.ts";

/** Content categories shown in the bar and the breakdown; `unattributed` is shown separately. */
export type CategoryKey = Exclude<keyof CategoryTokens, "unattributed">;

export const CATEGORY_ORDER: CategoryKey[] = [
  "systemPrompt",
  "toolDeclarations",
  "userMessages",
  "assistantMessages",
  "toolCalls",
  "toolResults",
  "otherMessages",
];

export const CATEGORY_LABELS: Record<CategoryKey, string> = {
  systemPrompt: "System prompt",
  toolDeclarations: "Tool declarations",
  userMessages: "User messages",
  assistantMessages: "Assistant messages",
  toolCalls: "Tool calls",
  toolResults: "Tool results",
  otherMessages: "Other messages",
};

export const CATEGORY_COLORS: Record<CategoryKey, ReportColor> = {
  systemPrompt: "accent",
  toolDeclarations: "borderAccent",
  userMessages: "success",
  assistantMessages: "warning",
  toolCalls: "error",
  toolResults: "dim",
  otherMessages: "muted",
};

export function pct(value: number, total: number): string {
  if (total <= 0) return "0.0%";
  return `${((value / total) * 100).toFixed(1)}%`;
}

export function padLeft(text: string, width: number): string {
  return text.padStart(width, " ");
}

export function padRight(text: string, width: number): string {
  return text.padEnd(width, " ");
}

/**
 * Readable "from" label for a prompt part or tool declaration: the declared owner package, or
 * how Pi loaded it. Pi reports path-based package sources (such as `..` for a development
 * install) as the raw path, which reads like a placeholder, so they get a `local:` prefix.
 */
export function fromLabel(item: { source: string; owner?: string | null }): string {
  if (item.owner) return item.owner;
  if (item.source === "auto") return "auto-discovered";
  if (/^(\.|\/|~)/.test(item.source)) return `local:${item.source}`;
  return item.source;
}

export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function allocateBlocks(values: number[], totalBlocks: number): number[] {
  const total = sum(values);
  if (total <= 0 || totalBlocks <= 0) {
    return values.map(() => 0);
  }

  const exact = values.map((value) => (value / total) * totalBlocks);
  const counts = exact.map((value) => Math.floor(value));
  const remaining = totalBlocks - sum(counts);

  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - counts[index] }))
    .sort((a, b) => b.remainder - a.remainder);

  for (let i = 0; i < remaining; i += 1) {
    counts[byRemainder[i]?.index ?? 0] += 1;
  }

  return counts;
}

export function healthColor(analysis: Pick<ContextAnalysis, "pressurePercent">): ReportColor {
  const pressure = analysis.pressurePercent;
  if (pressure === null) return "dim";
  if (pressure >= 90) return "error";
  if (pressure >= 70) return "warning";
  return "success";
}
