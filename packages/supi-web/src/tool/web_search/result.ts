import { type AgentToolResult, DEFAULT_MAX_LINES } from "@earendil-works/pi-coding-agent";
import { readContinuation } from "@mrclrchtr/supi-core/spill";
import { writeTempFile } from "../../temp-file.ts";
import type { WebSearchSource } from "./parse.ts";
import type { WebSearchOutput } from "./result-schema.ts";

/**
 * Upper bound for the model-visible text of one search, including the omission notice.
 * Whole sources are kept in provider order while they fit; the complete formatted result
 * goes to a file. See `docs/ops/web-search-design.md` § Inline budget.
 */
export const WEB_SEARCH_INLINE_MAX_BYTES = 12 * 1024;

/** Room kept for the omission notice, whose file path length varies. */
const NOTICE_RESERVE_BYTES = 512;

/** Byte budget for source text. */
const SOURCE_TEXT_MAX_BYTES = WEB_SEARCH_INLINE_MAX_BYTES - NOTICE_RESERVE_BYTES;

/** Final search result requires source data as well as direct-call text. */
export type WebSearchResult = AgentToolResult<WebSearchDetails> & {
  structuredContent: WebSearchOutput;
};

/** Human-facing and model-facing facts for one Web Search result. */
export interface WebSearchDetails extends Record<string, unknown> {
  sourceCount: number;
  excerptCount: number;
  /** Sources left out of the model-visible text; they remain in the full output file. */
  omittedSourceCount: number;
  /** Set when the last shown source was cut. */
  sourceCut?: boolean;
  fullOutputPath?: string;
}

/** Model-visible text for one search and what it left out. */
export interface WebSearchInlineOutput {
  text: string;
  /** Sources shown in `text`, including one that was cut. */
  shownSourceCount: number;
  /** Set when the only shown source was larger than the budget and was cut. */
  sourceCut: boolean;
  /** Complete formatted result; set whenever a source was omitted or cut. */
  fullOutputPath?: string;
}

/**
 * Fit formatted sources into {@link WEB_SEARCH_INLINE_MAX_BYTES} and Pi's line limit.
 *
 * Keeps whole sources in provider order and always at least the first one. A first source
 * larger than the budget is cut, at a line boundary where that keeps most of the text. Any
 * omission writes the complete Markdown to a file and appends a notice with the shown, total,
 * and omitted counts, the file path, and the `read` offset of the first unseen line.
 *
 * Unlike the other web tools, this does not use `truncateHeadToSpill`: it selects whole sources
 * within a 12 KB budget (#744), which a plain head cut cannot express. It shares only the
 * `read` continuation wording.
 */
export async function limitSearchOutput(
  sources: WebSearchSource[],
): Promise<WebSearchInlineOutput> {
  const blocks = sources.map(formatSourceBlock);
  const full = joinSearchMarkdown(blocks);
  if (fits(full, WEB_SEARCH_INLINE_MAX_BYTES)) {
    return { text: full, shownSourceCount: sources.length, sourceCut: false };
  }

  const shownSourceCount = countFittingBlocks(blocks);
  const inline = joinSearchMarkdown(blocks.slice(0, shownSourceCount));
  const shownText = cutToLimits(inline);
  const sourceCut = shownText !== inline;
  const fullOutputPath = await writeTempFile(full, "web-search", ".md");
  const notice = formatOmissionNotice({
    shown: shownSourceCount,
    total: sources.length,
    cut: sourceCut,
    fullOutputPath,
    nextOffset: nextReadOffset(full, shownText),
  });
  return { text: `${shownText}\n\n${notice}`, shownSourceCount, sourceCut, fullOutputPath };
}

/** Assemble a successful Web Search result. */
export function buildSearchResult(
  sources: WebSearchSource[],
  output: WebSearchInlineOutput,
): WebSearchResult {
  const sourceCount = sources.length;
  const excerptCount = sources.reduce((count, source) => count + source.excerpts.length, 0);
  const omittedSourceCount = sourceCount - output.shownSourceCount;
  return {
    content: [{ type: "text", text: output.text }],
    structuredContent: {
      sources: sources.map(({ title, url, excerpts, sourceDate }) => ({
        title,
        url,
        excerpts: [...excerpts],
        ...(sourceDate ? { sourceDate } : {}),
      })),
      sourceCount,
      excerptCount,
      modelOutput: {
        truncated: output.fullOutputPath !== undefined,
        ...(output.fullOutputPath ? { fullOutputPath: output.fullOutputPath } : {}),
      },
    },
    details: {
      sourceCount,
      excerptCount,
      omittedSourceCount,
      ...(output.sourceCut ? { sourceCut: true } : {}),
      fullOutputPath: output.fullOutputPath,
    },
  };
}

const SEARCH_INTRODUCTION =
  "Source excerpts. Dates are provider-reported publication or modification dates.";

function joinSearchMarkdown(blocks: string[]): string {
  if (blocks.length === 0) return "No web search sources found.";
  return [SEARCH_INTRODUCTION, ...blocks].join("\n\n");
}

/** Count leading blocks that fit the source budget with the introduction; at least one. */
function countFittingBlocks(blocks: string[]): number {
  let bytes = Buffer.byteLength(SEARCH_INTRODUCTION, "utf8");
  let lines = countLines(SEARCH_INTRODUCTION);
  let count = 0;
  for (const block of blocks) {
    bytes += 2 + Buffer.byteLength(block, "utf8");
    lines += 1 + countLines(block);
    if (count > 0 && (bytes > SOURCE_TEXT_MAX_BYTES || lines > DEFAULT_MAX_LINES)) break;
    count += 1;
  }
  return count;
}

function fits(text: string, maxBytes: number): boolean {
  return Buffer.byteLength(text, "utf8") <= maxBytes && countLines(text) <= DEFAULT_MAX_LINES;
}

function countLines(text: string): number {
  let lines = 1;
  for (const character of text) if (character === "\n") lines += 1;
  return lines;
}

/**
 * Cut text to the line limit and the source byte budget. Prefer the last line break when it
 * keeps at least half of the allowed text; otherwise cut mid-line at a character boundary, so
 * a long single-line excerpt still shows its beginning.
 */
function cutToLimits(text: string): string {
  const lineCut = text.split("\n").slice(0, DEFAULT_MAX_LINES).join("\n");
  const bytes = Buffer.from(lineCut, "utf8");
  if (bytes.length <= SOURCE_TEXT_MAX_BYTES) return lineCut;

  let end = SOURCE_TEXT_MAX_BYTES;
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  const byteCut = bytes.subarray(0, end).toString("utf8");
  const lineBreak = byteCut.lastIndexOf("\n");
  return lineBreak >= byteCut.length / 2 ? byteCut.slice(0, lineBreak) : byteCut;
}

function formatSourceBlock(source: WebSearchSource): string {
  const lines = [`### [${escapeLinkText(source.title)}](<${escapeUrl(source.url)}>)`];
  if (source.sourceDate) lines.push(`Source date: ${source.sourceDate}`);
  for (const excerpt of source.excerpts) lines.push("", formatExcerpt(excerpt));
  return lines.join("\n");
}

/**
 * 1-based line of `full` where the text after its prefix `shown` starts. A prefix cut inside a
 * line continues at that line.
 */
function nextReadOffset(full: string, shown: string): number {
  const shownLines = countLines(shown);
  return full[shown.length] === "\n" ? shownLines + 1 : shownLines;
}

function formatOmissionNotice(options: {
  shown: number;
  total: number;
  cut: boolean;
  fullOutputPath: string;
  nextOffset: number;
}): string {
  const { shown, total, cut, fullOutputPath, nextOffset } = options;
  const omitted = total - shown;
  const parts = [`Showing ${shown} of ${total} ${total === 1 ? "source" : "sources"}`];
  // A cut source counts as shown; its rest is in the full output.
  if (omitted > 0) parts.push(`${omitted} omitted`);
  if (cut) parts.push(`source ${shown} cut`);
  const limit = `${WEB_SEARCH_INLINE_MAX_BYTES / 1024} KB`;
  return `[${parts.join(", ")} to stay under ${limit}. Full output: ${fullOutputPath}. ${readContinuation(nextOffset)}]`;
}

function formatExcerpt(excerpt: string): string {
  const lines = excerpt.split(/\r?\n/);
  return lines.map((line) => `> ${line}`).join("\n");
}

function escapeLinkText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\r?\n/g, " ");
}

function escapeUrl(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/>/g, "\\>").replace(/\r?\n/g, "");
}
