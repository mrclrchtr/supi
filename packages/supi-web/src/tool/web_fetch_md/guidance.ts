import type { WebToolPromptSurface } from "../tool-specs.ts";

export const toolDescription =
  "Fetch a public http(s) URL as best-effort Markdown; PDFs return page text, images a saved file path. Use gh for GitHub URLs when available.";

export const promptSnippet = "fetch a public URL as Markdown";

export const promptGuidelines: string[] = [];

/** Return the static prompt surface for web_fetch_md. */
export function getWebFetchPromptSurface(): WebToolPromptSurface {
  return {
    description: toolDescription,
    promptSnippet,
    promptGuidelines,
  };
}
