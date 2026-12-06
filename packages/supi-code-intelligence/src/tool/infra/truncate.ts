import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateHead,
} from "@earendil-works/pi-coding-agent";

/** Options for {@link truncateToolContent}. */
export interface TruncateToolContentOptions {
  /** Max lines (defaults to pi's {@link DEFAULT_MAX_LINES}). */
  maxLines?: number;
  /** Max bytes (defaults to pi's {@link DEFAULT_MAX_BYTES}). */
  maxBytes?: number;
}

/** Result of truncating a tool's model-facing content. */
export interface TruncatedToolContent {
  /** Content, with a `[truncated: ...]` notice appended when truncation occurred. */
  text: string;
  /** Whether truncation occurred. */
  truncated: boolean;
}

/**
 * Head-truncate model-facing tool content to pi defaults and append a
 * `[truncated: kept N of M lines (X of Y)]` notice when truncation occurs.
 *
 * Used by the code-intelligence tool adapter so every tool emits uniformly
 * bounded output regardless of which executor produced it. Short content is
 * returned unchanged (`truncated: false`, no notice). `details` are never
 * truncated — only the markdown `content` string passes through here.
 *
 * Head truncation (not tail) is correct for code-intelligence output: results
 * are ranked/structured and the most relevant entries come first.
 */
export function truncateToolContent(
  content: string,
  options: TruncateToolContentOptions = {},
): TruncatedToolContent {
  const result = truncateHead(content, {
    maxLines: options.maxLines ?? DEFAULT_MAX_LINES,
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
  });
  if (!result.truncated) {
    return { text: content, truncated: false };
  }
  const notice = `\n[truncated: kept ${result.outputLines} of ${result.totalLines} lines (${formatSize(result.outputBytes)} of ${formatSize(result.totalBytes)})]\n`;
  return { text: `${result.content}${notice}`, truncated: true };
}

import { truncateHeadToSpill, writeSpillFile } from "@mrclrchtr/supi-core/spill";
import type { CodeIntelResult } from "../../types/index.ts";
import { boundModelContent } from "../result/model-budget.ts";
import type { ToolOutputTruncationDetails } from "../result/types.ts";

type BoundedCodeToolResult = {
  content: Array<{ type: "text"; text: string }>;
  details: CodeIntelResult["details"];
};

interface BoundOptions {
  toolName: string;
  maxLines?: number;
  maxBytes?: number;
}

/**
 * Apply the canonical output bound to one assembled code-tool result. A content within the
 * economic preview budget is kept as a head within the Pi safety limits; when cut, the full
 * content spills and the notice names the `read` offset to continue at. A shortened preview is
 * not a prefix of the content: it names the spill file without an offset. A display-only
 * continuation does not add text to model content. File failure is fatal only when model
 * content would otherwise be lost.
 */
export function boundCodeToolResult(
  content: string,
  details: CodeIntelResult["details"],
  options: BoundOptions,
): BoundedCodeToolResult {
  const displayTruncated = details?.truncation?.displayTruncated === true;
  const withTruncation = (truncation: ToolOutputTruncationDetails) =>
    details
      ? {
          ...details,
          truncation: { ...truncation, ...(displayTruncated ? { displayTruncated } : {}) },
        }
      : details;

  const preview = boundModelContent(content, details);
  if (preview.truncated) {
    const { text } = truncateToolContent(preview.text, {
      maxLines: options.maxLines,
      maxBytes: options.maxBytes,
    });
    // Model content would be lost without the file, so a failed write is fatal.
    const spillPath = saveFullContent(content, options.toolName);
    return {
      content: [
        { type: "text" as const, text: `_Full output saved to: \`${spillPath}\`_\n\n${text}` },
      ],
      details: withTruncation({ truncated: true, fullOutputPath: spillPath }),
    };
  }

  const head = truncateHeadToSpill(content, {
    owner: SPILL_OWNER,
    name: spillName(options.toolName),
    maxLines: options.maxLines,
    maxBytes: options.maxBytes,
  });
  if (head.truncated) {
    if (head.spillError !== undefined) throw head.spillError;
    return {
      content: [{ type: "text" as const, text: head.text }],
      details: withTruncation({ truncated: true, fullOutputPath: head.fullOutputPath }),
    };
  }
  return {
    content: [{ type: "text" as const, text: content }],
    details: withTruncation({
      truncated: false,
      ...(displayTruncated ? displayContinuation(content, options.toolName) : {}),
    }),
  };
}

/** Spill path for evidence the TUI omits; optional, so a failed write keeps the result. */
function displayContinuation(content: string, toolName: string): { fullOutputPath?: string } {
  if (content.length === 0) return {};
  try {
    return { fullOutputPath: saveFullContent(content, toolName) };
  } catch {
    return {};
  }
}

const SPILL_OWNER = "code-intelligence";

function spillName(toolName: string): string {
  return `${toolName}-output.md`;
}

function saveFullContent(content: string, toolName: string): string {
  return writeSpillFile({ owner: SPILL_OWNER, name: spillName(toolName), content });
}
