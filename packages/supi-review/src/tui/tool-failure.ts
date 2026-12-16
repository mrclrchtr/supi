/** Bounded, redacted failure cause for review tool execution errors. */

import { stripVTControlCharacters } from "node:util";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Text } from "@earendil-works/pi-tui";
import { redactDeclineSecrets } from "../tool/review_run/recovery.ts";

const MAX_FAILURE_CAUSE_CHARACTERS = 4096;
const MAX_COLLAPSED_FAILURE_ROWS = 2;
const MAX_EXPANDED_FAILURE_ROWS = 20;

interface FailureCause {
  text: string;
  limited: boolean;
}

function plainFailureText(value: unknown): string {
  if (typeof value !== "string") return "";
  const normalized = stripVTControlCharacters(value)
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, (character) => (character === "\n" ? character : ""));
  return redactDeclineSecrets(normalized).trim();
}

function readFailureCause(result: {
  content?: Array<{ type: string; text?: string }>;
}): FailureCause {
  let text = "";
  const blocks = Array.isArray(result.content) ? result.content : [];
  for (const block of blocks) {
    if (block?.type !== "text") continue;
    const part = plainFailureText(block.text);
    if (!part) continue;
    text += `${text ? "\n" : ""}${part}`;
    if (text.length > MAX_FAILURE_CAUSE_CHARACTERS) break;
  }
  return {
    text: text.slice(0, MAX_FAILURE_CAUSE_CHARACTERS),
    limited: text.length > MAX_FAILURE_CAUSE_CHARACTERS,
  };
}

/** Bounded failure output: one short cause when collapsed, more when expanded. */
class ToolFailureResult implements Component {
  constructor(
    private readonly cause: FailureCause,
    private readonly options: { expanded: boolean; label: string },
    private readonly theme: Theme,
  ) {}

  render(width: number): readonly string[] {
    const { expanded, label } = this.options;
    const body = expanded ? this.cause.text : this.cause.text.replace(/\s+/g, " ");
    const text = `${label}${body ? `\n${body}` : ""}`;
    const rows = new Text(this.theme.fg("error", text), 0, 0).render(width);
    const maxRows = expanded ? MAX_EXPANDED_FAILURE_ROWS : MAX_COLLAPSED_FAILURE_ROWS;
    if (!this.cause.limited && rows.length <= maxRows) return rows;
    const disclosure = expanded
      ? "Failure text limited."
      : "Failure text limited; expand for more.";
    return [
      ...rows.slice(0, maxRows),
      ...new Text(this.theme.fg("dim", disclosure), 0, 0).render(width),
    ];
  }

  invalidate(): void {}
}

/** Show a failed tool call with its bounded, redacted actionable cause. */
export function renderToolFailure(
  label: string,
  result: { content?: Array<{ type: string; text?: string }> },
  expanded: boolean,
  theme: Theme,
): Component {
  return new ToolFailureResult(readFailureCause(result), { expanded, label }, theme);
}
