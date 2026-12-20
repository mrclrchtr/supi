import type { AgentToolResult, Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { renderRunResult } from "../tool/review_run/render.ts";

const firstText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const part = content.find((entry) => entry?.type === "text");
  return typeof part?.text === "string" ? part.text : "";
};

/**
 * Show delivered tasks even while siblings run. A wait update has only a status line.
 */
export function renderReviewCollection(
  result: AgentToolResult<unknown>,
  options: { expanded: boolean; isPartial: boolean },
  theme: Theme,
) {
  const details = result.details as { kind?: unknown } | undefined;
  if (details?.kind === "review-batch" && !options.isPartial) {
    return renderRunResult(result, options, theme);
  }
  return new Text(theme.fg("dim", firstText(result.content).split("\n", 1)[0] ?? ""), 0, 0);
}

/** Render a Background Review `agent_cancel` result or Completion Notice as its plain text. */
export function renderReviewText(
  message: { content?: unknown },
  _options: { expanded: boolean },
  theme: Theme,
): Text {
  return new Text(theme.fg("dim", firstText(message.content)), 0, 0);
}
