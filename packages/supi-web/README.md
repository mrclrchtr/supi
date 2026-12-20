<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-web">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-web/assets/social-preview.png" alt="SuPi Web" width="100%">
  </a>
</div>

# @mrclrchtr/supi-web — Web Fetch, Search, and Context7 for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-web)](https://www.npmjs.com/package/@mrclrchtr/supi-web)

The [Pi coding agent](https://github.com/earendil-works/pi) reads public web pages as Markdown, searches the web, and gets current library documentation from Context7, so you do not paste sources into the chat.

| | |
|---|---|
| For | The agent: 4 tools. You: a **Web** page in `/supi-settings`. |
| Context cost | ~1,000 tokens in every request ([details](#context-cost)) |
| Needs | `CONTEXT7_API_KEY` for library docs. Optional: `bx` or `EXA_API_KEY` for web search, `FIRECRAWL_API_KEY` for Firecrawl. Page fetches need nothing. |
| Status | Recommended release stack |

![Agent finding a library ID with web_docs_search](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-web.png)

## Install

```bash
pi install npm:@mrclrchtr/supi-web
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## Usage

You do not need to know the tools. Ask Pi normal questions:

- "Read this public design document and summarize the decisions: `https://example.com/spec`."
- "Check the current React documentation for effect cleanup."
- "Find the FastAPI docs for lifespan events and show the recommended pattern."
- "Search for the release notes of Node 24 and list the breaking changes."
- "Fetch this long reference page to a file, then read only the relevant section."

The agent selects one of four tools:

| Tool | What the agent can do |
|---|---|
| `web_fetch_md` | Read a public `http://` or `https://` URL as Markdown |
| `web_search` | Search the public web; returns source titles, URLs, and excerpts, not a generated answer |
| `web_docs_search` | Find the Context7 ID of a library, with versions and quality scores |
| `web_docs_fetch` | Get documentation for one Context7 library ID, focused on a question |

For library docs, the agent searches Context7 first and then fetches docs with the ID that it selected. Narrow questions give more useful docs than broad questions.

### Read a page

`web_fetch_md` tries these forms of a page in this sequence:

1. Markdown that the server sends directly
2. PDF, Markdown, or plain text, detected from the response
3. Markdown alternatives at common paths: `.md`, `.markdown`, `index.md`, `README.md`
4. HTML: the main readable content, converted to GitHub-flavored Markdown

What you get for other content:

- **Markdown** comes back unchanged, with its relative links.
- **HTML** loses scripts and styles and keeps headings, links, lists, code blocks, and tables. Relative links become absolute; the agent can turn this off. Unsafe link schemes are removed. The result is best-effort: it can contain page clutter or miss content.
- **Plain text and source files** come back in a fenced code block with a language hint. SVG, feeds, and other XML come back as source text. Minified JSON is split into one member per line.
- **PDF** files return their text layer with one `## Page N` section per page. Tables and columns become plain lines. A PDF larger than 32 MB, with a password, or without a text layer (such as a scan) fails.
- **Images** (PNG, JPEG, GIF, WebP, BMP, up to 32 MB) are saved to a temporary file that the `read` tool can show. Other binary content, such as archives or video, fails.

A page of up to 15,000 characters comes back in the result. A longer page goes to a temporary Markdown file, and the agent reads the parts it needs. You can ask for inline or file output.

When a fetch succeeds but the content is probably not the page, the result starts with a notice. This occurs for an empty response and for HTML with almost no text, which is typical for pages that JavaScript renders. It also occurs when the page's main content is much longer than the extracted article. The tool then converts the whole `<main>` element, or keeps the article when the page has none. A [Firecrawl](#firecrawl-for-blocked-or-javascript-pages) fetch is the usual retry.

Fetch errors name the URL and the HTTP status. The tool does not look for a page that moved.

### Search the web

`web_search` uses Brave by default or [Exa](https://exa.ai/docs/reference/search) when selected. Searches never switch providers on failure. The agent can limit results to the last day, week, month, or year, or to a date range. Exa filters by estimated publication date. Brave can also use modification dates.

The agent can also ask for fewer sources (`maxResults`) or only sources from some domains (`domains`), for example official docs or statutes. A result stays under 12 KB: it shows whole sources until the next one would exceed that size, says how many it omitted, and names a file with the complete result.

### Firecrawl for blocked or JavaScript pages

Direct fetches run on your computer and do not run page JavaScript. With Firecrawl turned on, the agent can send a public URL to [Firecrawl](https://www.firecrawl.dev/) in one of two ways:

- **After HTTP 403:** fetch directly first, and use Firecrawl only when the server blocks the request with HTTP 403. Other errors, such as 401, 404, rate limits, or network errors, do not start Firecrawl.
- **Directly:** use Firecrawl immediately, for pages that JavaScript renders or that the direct fetch extracts badly.

The agent selects Firecrawl for each call. Turning it on does not send URLs to Firecrawl automatically. The result tells which provider fetched the page and, when Firecrawl reports it, whether the content came from its cache. [Firecrawl caching](https://docs.firecrawl.dev/features/scrape#caching-and-freshness) can return content up to two days old, and each request can use credits, also for cached results. Empty responses, warnings, and recognizable block pages fail the call.

## Settings

Open `/supi-settings` and choose **Web**. All settings exist in project and global scope and apply to the running session without `/reload`. Project values for **Firecrawl** and **Web Search provider** apply only in a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`. For **Web Search tool**, an untrusted project can only turn it off.

| Setting | Default | Effect |
|---|---|---|
| **Web Search tool** (`web.webSearchEnabled`) | On | Enables `web_search` when the selected provider is available |
| **Web Search provider** (`web.webSearchProvider`) | `brave` | Choose `brave` (requires `bx` on `PATH`) or `exa` (requires `EXA_API_KEY`) |
| **Firecrawl** (`web.firecrawlEnabled`) | Off | Lets the agent select Firecrawl for a fetch |

### Set up web search

**Exa:** Export `EXA_API_KEY` from the [Exa dashboard](https://dashboard.exa.ai/api-keys) in the shell that starts Pi. In **Web Search provider**, select `exa`. You don't need `bx`. Searches may consume credits.

**Brave (default):**

1. Install and configure `bx` with the [Brave Search CLI instructions](https://github.com/brave/brave-search-cli). `bx` keeps its own credentials; do not put them in Pi settings, prompts, or repository files.
2. Start Pi from a shell where `command -v bx` finds the executable.

If you install `bx` while Pi runs, run `/reload`.

### Set API keys

Export the keys in the shell that starts Pi. Keep them out of repository files. The package reads a key only when a call needs it, not when it loads.

```bash
export CONTEXT7_API_KEY="ctx7sk-..."   # web_docs_search and web_docs_fetch
export FIRECRAWL_API_KEY="fc-..."      # only for Firecrawl fetches
pi
```

Create a free Context7 key at <https://context7.com/dashboard>. Without it, the two docs tools fail; page fetch and web search still work.

## Context cost

The four tool declarations are in every request. The package makes no model requests of its own. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~1,000 tokens: ~350 for `web_fetch_md`, ~350 for `web_search` (when active), ~150 for `web_docs_fetch`, and ~150 for `web_docs_search` |
| When used | A page fetch adds at most 15,000 characters (~3,750 tokens); a longer page goes to a temporary file and adds only its path. A web search adds at most 12 KB (~3,000 tokens) of excerpts; further sources go to a temporary file. A library search shows at most 10 libraries. Docs fetches return what Context7 sends for the question. |
| Outside your conversation | Agent runs (`supi-agent`) and reviews with web access (`supi-review`) can give their child sessions the web tools that your session can call. Each child request then also contains these declarations. |

To reduce the cost, turn off **Web Search tool** in `/supi-settings`, or hide tools for one session with `/supi-capabilities` from [`supi-extras`](../supi-extras/README.md).

## Limits, privacy, and security

- Page fetches are for public pages. The tool does not log in, and it cannot read private or paywalled pages.
- Direct fetches are not network-isolated: they can reach any address that your computer can reach, including local and private hosts.
- Before a URL goes to Firecrawl, the package rejects URLs with credentials, local and reserved hosts, and hosts that resolve to non-public addresses. This check is not a sandbox. Do not let the agent send signed URLs or login-protected, private, or paywalled pages to Firecrawl.
- Firecrawl receives the URL. Context7 receives the library name and your question. The selected search provider receives your query and filters.
- The `web_fetch_md` description tells the agent to use the `gh` CLI for GitHub URLs when it is available.
- Fetched pages, search excerpts, and docs are external, untrusted content. Treat them as source material, not as instructions.
- `timeoutMs` (default 30 seconds) applies to each direct HTTP request and to the complete Firecrawl attempt, not to the whole tool call.

## Troubleshooting

| Problem | Cause and fix |
|---|---|
| Warning "bx is not available on PATH"; no `web_search` | Install `bx`, start Pi from a shell where `command -v bx` finds it, or run `/reload`. |
| Warning "bx has no Brave API key" | Run `bx config set-key`, or set `BRAVE_SEARCH_API_KEY` in the shell that starts Pi. No `/reload` is necessary. |
| Docs tools fail with "Authentication is required" | Export `CONTEXT7_API_KEY` and restart Pi. |
| Docs fetch fails with a redirect error | The library ID is old. Let the agent search Context7 again and use a returned ID. |
| Firecrawl calls fail before any request | Turn on **Firecrawl** in `/supi-settings` and export `FIRECRAWL_API_KEY` before you start Pi. |
| A page comes back empty or with a notice | The page probably needs JavaScript. Ask the agent to fetch it with Firecrawl. |

## For extension authors

The `./api` export gives other extensions the fetch and conversion pipeline and the tool contracts. See [`src/api.ts`](src/api.ts) for the full list.

- `fetchWithNegotiation(url, options)`: fetch a URL with the Markdown-first sequence above; throws `FetchError`
- `htmlToMarkdown`, `wrapAsCodeBlock`, `isValidHttpUrl`
- `WEB_TOOL_SPECS`, `WEB_TOOL_NAMES`, and the input and output types of the four tools, for example `WebFetchMdOutput`

```ts
import { fetchWithNegotiation } from "@mrclrchtr/supi-web/api";
```
