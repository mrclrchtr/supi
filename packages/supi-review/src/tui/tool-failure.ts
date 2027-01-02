/** Bounded, redacted failure cause for review tool execution errors. */

import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Text } from "@earendil-works/pi-tui";
import { sanitizeReviewFailureText } from "../failure-text.ts";
import {
  EMPTY_CORRECTION_REASON,
  VERIFICATION_UNAVAILABLE_PREFIX,
} from "../tool/review_run/verification-messages.ts";

const MAX_FAILURE_CAUSE_CHARACTERS = 4096;
const MAX_COLLAPSED_FAILURE_ROWS = 2;
const MAX_EXPANDED_FAILURE_ROWS = 20;

interface FailureCause {
  text: string;
  limited: boolean;
}

function readFailureCause(result: {
  content?: Array<{ type: string; text?: string }>;
}): FailureCause {
  let text = "";
  const blocks = Array.isArray(result.content) ? result.content : [];
  for (const block of blocks) {
    if (block?.type !== "text" || typeof block.text !== "string") continue;
    // Pi appends the full input to validation errors, including private task instructions.
    const argumentsStart = block.text.search(/^Received arguments:$/m);
    const part = sanitizeReviewFailureText(
      argumentsStart < 0 ? block.text : block.text.slice(0, argumentsStart),
    );
    if (part) text += `${text ? "\n" : ""}${part}`;
    if (argumentsStart >= 0 || text.length > MAX_FAILURE_CAUSE_CHARACTERS) break;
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
  const cause = readFailureCause(result);
  if (cause.text === VERIFICATION_UNAVAILABLE_PREFIX + EMPTY_CORRECTION_REASON) {
    return new Text(theme.fg("warning", cause.text), 0, 0);
  }
  return new ToolFailureResult(cause, { expanded, label }, theme);
}
