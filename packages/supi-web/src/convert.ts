/**
 * HTML → Markdown conversion via JSDOM + Readability + Turndown.
 */

import { Readability } from "@mozilla/readability";
import { JSDOM, VirtualConsole } from "jsdom";
import Turndown from "turndown";
import { guessLanguage } from "./fetch.ts";
import { languageForContentType } from "./media.ts";

const ORIGINAL_URL_ATTRIBUTE = "data-supi-original-url";

/**
 * Readability keeps one top container and only its qualifying siblings, so a page that nests each
 * section in its own container loses all but one section. Extraction counts as lossy when the
 * article holds less than this share of the page's visible text...
 */
const EXTRACTION_LOSS_RATIO = 0.5;
/** ...and at least this many characters of visible text are missing, so menus alone never count. */
const EXTRACTION_LOSS_MIN_CHARS = 2000;

/** Text that reader-mode extraction dropped from a page; see {@link convertHtml}. */
export interface ExtractionLoss {
  /** Visible text characters in the Readability article. */
  articleChars: number;
  /**
   * Visible text characters in the page's main element, or, when it has none, in its body
   * without navigation, header, footer, and sidebar landmarks.
   */
  pageChars: number;
  /**
   * Content that was converted: `main` when the page's main element replaced the article,
   * `article` when the page has no main element and the incomplete article was kept.
   */
  source: "main" | "article";
}

/** Markdown converted from a response, with any text that extraction dropped. */
export interface HtmlConversion {
  markdown: string;
  extractionLoss?: ExtractionLoss;
}

/**
 * Convert HTML to clean Markdown.
 *
 * @param html - Raw HTML string.
 * @param baseUrl - Base URL for resolving relative links.
 * @param options.absLinks - Whether to absolutize HTML links and image sources. False preserves
 * original destinations; unsafe URL schemes are removed in either mode.
 * @returns Clean Markdown string.
 */
export async function htmlToMarkdown(
  html: string,
  baseUrl: string,
  options: { absLinks?: boolean; contentType?: string } = {},
): Promise<string> {
  return (await convertHtml(html, baseUrl, options)).markdown;
}

/**
 * Convert HTML to clean Markdown like {@link htmlToMarkdown} and report extraction loss.
 *
 * When the Readability article holds much less text than the page's `main` element (or
 * `[role=main]`), the whole main element is converted instead. Without a main element the
 * article is kept, because the body also holds navigation and footers. Either way
 * `extractionLoss` reports the loss so callers can tell the reader.
 */
export async function convertHtml(
  html: string,
  baseUrl: string,
  options: { absLinks?: boolean; contentType?: string } = {},
): Promise<HtmlConversion> {
  const absLinks = options.absLinks ?? true;

  if (!isHtml(html)) {
    // Not HTML — wrap as fenced code block
    return { markdown: wrapAsCodeBlock(html, baseUrl, options.contentType) };
  }

  const doc = createDocument(html, baseUrl);
  if (!absLinks) rememberOriginalUrls(doc);

  // Remove script/style/noscript
  for (const tag of ["script", "style", "noscript"]) {
    for (const el of doc.querySelectorAll(tag)) {
      el.remove();
    }
  }

  // Readability mutates the document, so capture the reference text and main content first.
  const main = doc.querySelector("main, [role=main]");
  const mainHtml = main?.innerHTML;
  const pageChars = visibleTextLength((main ?? bodyWithoutLandmarks(doc))?.textContent);

  // Extract article content with Readability
  const readability = new Readability(doc);
  const article = readability.parse();

  const title = article?.title?.trim() || doc.title?.trim() || "";

  const extractionLoss = article
    ? detectExtractionLoss(
        visibleTextLength(article.textContent),
        pageChars,
        mainHtml !== undefined,
      )
    : undefined;

  // Use Readability content, the main element when Readability lost text, or fall back to body
  const contentHtml =
    (extractionLoss?.source === "main" ? mainHtml : undefined) ||
    article?.content ||
    doc.body?.innerHTML ||
    html;

  // Re-parse content so we can manipulate it cleanly
  const contentDoc = createDocument(`<html><body>${contentHtml}</body></html>`, baseUrl);
  const body = contentDoc.body;

  normalizeLinks(body, baseUrl, absLinks);

  const turndown = await createTurndown();
  let markdown = turndown.turndown(body);
  markdown = cleanMarkdown(markdown);

  // Prepend title if not already present
  if (title && !markdown.trimStart().startsWith("# ")) {
    markdown = `# ${title}\n\n${markdown}`;
  }

  markdown = normalizeWhitespace(markdown);
  return extractionLoss ? { markdown, extractionLoss } : { markdown };
}

/** The body without navigation, header, footer, and sidebar landmarks, which Readability drops. */
function bodyWithoutLandmarks(doc: Document): Element | null {
  const body = doc.body?.cloneNode(true) as Element | undefined;
  if (!body) return null;
  for (const element of body.querySelectorAll(
    "nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo]",
  )) {
    element.remove();
  }
  return body;
}

function visibleTextLength(text: string | null | undefined): number {
  return (text ?? "").replace(/\s+/g, " ").trim().length;
}

function detectExtractionLoss(
  articleChars: number,
  pageChars: number,
  hasMain: boolean,
): ExtractionLoss | undefined {
  if (articleChars >= pageChars * EXTRACTION_LOSS_RATIO) return undefined;
  if (pageChars - articleChars < EXTRACTION_LOSS_MIN_CHARS) return undefined;
  return { articleChars, pageChars, source: hasMain ? "main" : "article" };
}

/**
 * Wrap plain text in a fenced code block.
 *
 * The language comes from the response content type when it names one, otherwise from the URL
 * extension: an API URL ending in `.js` can return JSON, and a feed URL has no extension.
 */
export function wrapAsCodeBlock(text: string, url: string, contentType = ""): string {
  const lang = languageForContentType(contentType) || guessLanguage(url);
  const unix = String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const normalized = lang === "json" ? reindentLongLineJson(unix) : unix;

  // Find longest backtick sequence so we can choose a fence that won't conflict
  const backticks = normalized.match(/`+/g) || [];
  let maxTicks = 0;
  for (const bt of backticks) {
    maxTicks = Math.max(maxTicks, bt.length);
  }
  const fence = "`".repeat(Math.max(3, maxTicks + 1));
  const body = normalized.endsWith("\n") ? normalized : `${normalized}\n`;
  const prefix = lang ? `${fence}${lang}\n` : `${fence}\n`;
  return normalizeWhitespace(`${prefix}${body}${fence}\n`);
}

/** Lines longer than this are cut by line-based readers such as `read` and grep output. */
const READABLE_LINE_CHARS = 500;

/**
 * Put each member of minified JSON on its own line so line-based tools can read and search it.
 * Only whitespace between tokens changes: values are copied character by character, never
 * parsed and re-serialized, so large integers and escape sequences stay exact. Text that
 * already has short lines, or is not valid JSON, is returned unchanged.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one linear token scan
function reindentLongLineJson(text: string): string {
  if (!text.split("\n").some((line) => line.length > READABLE_LINE_CHARS)) return text;
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  const out: string[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let emptyContainer = false;
  const newline = () => out.push("\n", "  ".repeat(depth));
  for (const char of text) {
    if (inString) {
      out.push(char);
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === " " || char === "\n" || char === "\t") continue;
    if (char === "}" || char === "]") {
      depth--;
      if (!emptyContainer) newline();
      out.push(char);
      emptyContainer = false;
      continue;
    }
    if (emptyContainer) newline();
    emptyContainer = false;
    if (char === "{" || char === "[") {
      depth++;
      out.push(char);
      emptyContainer = true;
    } else if (char === ",") {
      out.push(char);
      newline();
    } else if (char === ":") {
      out.push(": ");
    } else {
      out.push(char);
      if (char === '"') inString = true;
    }
  }
  return out.join("");
}

function createDocument(html: string, url: string): Document {
  const virtualConsole = new VirtualConsole();
  return new JSDOM(html, { url, virtualConsole }).window.document;
}

/**
 * Readability rewrites URLs during extraction. DOM attributes survive its cloning, so
 * remember original destinations there, discarding any input-supplied markers first.
 */
function rememberOriginalUrls(doc: Document): void {
  for (const element of doc.querySelectorAll(`[${ORIGINAL_URL_ATTRIBUTE}]`)) {
    element.removeAttribute(ORIGINAL_URL_ATTRIBUTE);
  }
  for (const element of doc.querySelectorAll("a[href], img[src]")) {
    const attribute = element.localName === "a" ? "href" : "src";
    element.setAttribute(ORIGINAL_URL_ATTRIBUTE, element.getAttribute(attribute) ?? "");
  }
}

/** Restore original destinations when requested and filter unsafe URLs in both modes. */
function normalizeLinks(root: Element, baseUrl: string, absLinks: boolean): void {
  for (const element of root.querySelectorAll("a, img")) {
    const attribute = element.localName === "a" ? "href" : "src";
    const original = absLinks ? null : element.getAttribute(ORIGINAL_URL_ATTRIBUTE);
    const value = original ?? element.getAttribute(attribute);
    if (value === null) continue;
    const normalized = normalizeUrl(value, baseUrl, absLinks);
    if (normalized) {
      element.setAttribute(attribute, normalized);
    } else {
      element.removeAttribute(attribute);
    }
  }
  for (const element of root.querySelectorAll(`[${ORIGINAL_URL_ATTRIBUTE}]`)) {
    element.removeAttribute(ORIGINAL_URL_ATTRIBUTE);
  }
}

/** Dangerous URI schemes that must never be used in href/src attributes. */
const DANGEROUS_SCHEMES = ["javascript:", "data:", "vbscript:", "file:"];

function hasDangerousScheme(value: string): boolean {
  // Case-insensitive scheme check: split on first ':' and compare lowercased
  const colonIndex = value.indexOf(":");
  if (colonIndex === -1) return false;
  const scheme = value.slice(0, colonIndex + 1).toLowerCase();
  return DANGEROUS_SCHEMES.includes(scheme);
}

function normalizeUrl(href: string, baseUrl: string, absLinks: boolean): string {
  const trimmed = String(href || "").trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:")
  ) {
    return trimmed;
  }
  if (hasDangerousScheme(trimmed)) {
    return "";
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    // Even after URL resolution, reject any non-http/https protocols
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return "";
    }
    return absLinks ? resolved.toString() : trimmed;
  } catch {
    return trimmed;
  }
}

async function createTurndown(): Promise<Turndown> {
  const td = new Turndown({
    codeBlockStyle: "fenced",
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    emDelimiter: "_",
  });

  // Try loading GFM plugins
  try {
    // @ts-expect-error — turndown-plugin-gfm has no @types package
    const gfmMod = await import("turndown-plugin-gfm");
    const gfm = (gfmMod as unknown as { default?: unknown }).default ?? gfmMod;
    const plugins: unknown[] = [];
    if (gfm && typeof gfm === "object") {
      const obj = gfm as Record<string, unknown>;
      if (typeof obj.gfm === "function") plugins.push(obj.gfm);
      if (typeof obj.tables === "function") plugins.push(obj.tables);
      if (typeof obj.strikethrough === "function") plugins.push(obj.strikethrough);
      if (typeof obj.taskListItems === "function") plugins.push(obj.taskListItems);
    }
    if (plugins.length > 0) {
      td.use(plugins as [(turndown: Turndown) => void]);
    }
  } catch {
    // GFM plugin optional
  }

  // Custom pre → fenced code rule
  td.addRule("preToFenced", {
    filter: ["pre"],
    replacement(_content: string, node: Turndown.Node) {
      const text = (node as unknown as HTMLElement).textContent ?? "";
      return `\n\n\`\`\`\n${String(text).replace(/\n+$/g, "")}\n\`\`\`\n\n`;
    },
  });

  return td;
}

function cleanMarkdown(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inCodeBlock = false;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      out.push(raw);
      continue;
    }
    if (
      !inCodeBlock &&
      (/^(copy|copy page|copied!?|copy to clipboard)$/i.test(trimmed) ||
        /^loading\.{3}$/i.test(trimmed))
    ) {
      continue;
    }
    out.push(raw);
  }

  return out.join("\n");
}

function normalizeWhitespace(text: string): string {
  return `${String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()}\n`;
}

function isHtml(text: string): boolean {
  const trimmed = (text || "").trimStart().slice(0, 2000).toLowerCase();
  return !!(
    trimmed.startsWith("<!doctype html") ||
    trimmed.startsWith("<html") ||
    trimmed.startsWith("<?xml") ||
    /<(head|body)\b/.test(trimmed) ||
    (trimmed.startsWith("<") && /<\/(html|head|body)>/.test(trimmed))
  );
}
