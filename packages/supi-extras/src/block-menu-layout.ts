/**
 * Code block layout of a rendered pi-tui `Markdown` component.
 *
 * Reads private Markdown state (`cachedTokens`, `blocks`, `paddingX`, `paddingY`,
 * `text`, `options.transform`). `probeMarkdownInternals()` checks that state at
 * load time; the Block Menu integration test pins it against the installed pi-tui.
 */
import { Markdown, type MarkdownTheme, stripTerminalSequences } from "@earendil-works/pi-tui";

/** Minimal marked token shape used by the patch. */
interface MarkdownToken {
  type: string;
  raw: string;
  text?: string;
}

/** Private Markdown state the patch depends on. */
export interface MarkdownInternals {
  text: string;
  paddingX: number;
  paddingY: number;
  options?: { transform?: (text: string, width: number) => string | undefined };
  cachedTokens?: WeakRef<{ source: string; tokens: MarkdownToken[] }>;
  blocks?: WeakRef<Map<string, { lines: string[] }>>;
}

/** One closed, top-level fenced code block in a rendered Markdown component. */
export interface CodeBlockLayout {
  /** Rendered line index of the opening fence line. */
  fenceLine: number;
  /** Rendered lines the block occupies, including the trailing spacing line. */
  lineCount: number;
  /** Start of `raw` in the tab-normalized source. */
  sourceStart: number;
  raw: string;
  /** Marked's code text: tab-normalized fallback when the source cannot be mapped. */
  text: string;
}

export interface RenderLayout {
  width: number;
  lines: readonly string[];
  source: string;
  blocks: CodeBlockLayout[];
}

export function internals(md: Markdown): MarkdownInternals {
  return md as unknown as MarkdownInternals;
}

/** True when `raw` is a fenced code block whose closing fence has arrived. */
export function isClosedFence(raw: string): boolean {
  const lines = raw.replace(/\n+$/, "").split("\n");
  if (lines.length < 2) return false;
  const open = /^ {0,3}(`{3,}|~{3,})/.exec(lines[0] ?? "");
  const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines.at(-1) ?? "");
  return (
    !!open?.[1] && !!close?.[1] && close[1][0] === open[1][0] && close[1].length >= open[1].length
  );
}

/** Content of a closed fenced block: no fences, opening-fence indentation removed. */
export function fencedContent(raw: string): string {
  const lines = raw.replace(/\n+$/, "").split("\n");
  const indent = /^ */.exec(lines[0] ?? "")?.[0].length ?? 0;
  return lines
    .slice(1, -1)
    .map((line) => line.replace(new RegExp(`^ {0,${indent}}`), ""))
    .join("\n");
}

/**
 * Map a range of Pi's tab-normalized source (each tab replaced by 3 spaces)
 * back to the original source. Returns undefined when the two do not match.
 */
export function originalSlice(
  original: string,
  normalized: string,
  start: number,
  length: number,
): string | undefined {
  if (original.replace(/\t/g, "   ") !== normalized) return undefined;
  let norm = 0;
  let from = -1;
  for (let i = 0; i <= original.length; i++) {
    if (norm === start && from < 0) from = i;
    if (norm === start + length) return from < 0 ? undefined : original.slice(from, i);
    if (norm > start + length) return undefined;
    norm += original[i] === "\t" ? 3 : 1;
  }
  return undefined;
}

/** True when `token` is a closed fenced code block rendered with Pi's fence line. */
function isRenderedClosedFence(token: MarkdownToken, firstLine: string | undefined): boolean {
  if (token.type !== "code" || !isClosedFence(token.raw)) return false;
  return stripTerminalSequences(firstLine ?? "")
    .trimStart()
    .startsWith("```");
}

/** Compute code block positions from the state the last render left behind. */
export function computeLayout(
  md: Markdown,
  width: number,
  lines: readonly string[],
): RenderLayout | undefined {
  const state = internals(md);
  const parsed = state.cachedTokens?.deref();
  const blockMap = state.blocks?.deref();
  if (!parsed || !blockMap || typeof state.paddingY !== "number") return undefined;

  const blocks: CodeBlockLayout[] = [];
  let line = state.paddingY;
  let cursor = 0;
  for (const token of parsed.tokens) {
    const rendered = blockMap.get(token.raw);
    if (!rendered) return undefined;
    const sourceStart = parsed.source.indexOf(token.raw, cursor);
    if (sourceStart >= 0) cursor = sourceStart + token.raw.length;
    if (sourceStart >= 0 && isRenderedClosedFence(token, lines[line])) {
      blocks.push({
        fenceLine: line,
        lineCount: rendered.lines.length,
        sourceStart,
        raw: token.raw,
        text: token.text ?? "",
      });
    }
    line += rendered.lines.length;
  }
  if (line !== lines.length - state.paddingY) return undefined;
  return { width, lines, source: parsed.source, blocks };
}

/**
 * Check that pi-tui's Markdown still exposes the private state the patch reads.
 *
 * @returns A failure reason, or undefined when the internals match.
 */
export function probeMarkdownInternals(): string | undefined {
  try {
    if (typeof Markdown?.prototype?.render !== "function") return "Markdown.render is missing";
    const identity = (text: string) => text;
    const theme: MarkdownTheme = {
      heading: identity,
      link: identity,
      linkUrl: identity,
      code: identity,
      codeBlock: identity,
      codeBlockBorder: identity,
      quote: identity,
      quoteBorder: identity,
      hr: identity,
      listBullet: identity,
      bold: identity,
      italic: identity,
      strikethrough: identity,
      underline: identity,
    };
    const md = new Markdown("intro\n\n```ts\nconst a = 1;\n```\n\nend", 1, 0, theme);
    const lines = Markdown.prototype.render.call(md, 40);
    const layout = computeLayout(md, 40, lines);
    if (!layout) return "Markdown token or block cache has an unexpected shape";
    if (layout.blocks.length !== 1) return "code block not found in Markdown layout";
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
