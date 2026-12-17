# Changelog

## [22.0.0]

- **Breaking:** Global **Web** settings now follow Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [20.3.0]

- For Exa web search without `bx`, export `EXA_API_KEY` and set `web.webSearchProvider` to `exa`. Brave remains the default. Searches never switch providers on failure.
- `web_search` reports an error if Exa ignores a requested filter instead of returning unfiltered results.

## [20.1.0]

- `web_fetch_md` no longer returns one section of a long page as if it were the whole page. Pages that put each section in its own container, such as the AWS sub-processor list and the AWS Customer Agreement, came back with a single section. When the extracted article holds less than half of the text of the page's `<main>` element, the whole main element is converted instead. A page without one keeps the article. In both cases the result starts with a notice that names the characters kept ([#795](https://github.com/mrclrchtr/supi/issues/795)).
- The descriptions of the four web tools are shorter (about 100 tokens less in every request). Each fact now has one place: the inline limit of `web_fetch_md` is on `outputMode`, the Firecrawl rules are on `fetchMode`, and `web_docs_search` results no longer end with a pointer to `web_docs_fetch`.

## [20.0.0]

- When `web_fetch_md`, `web_docs_fetch`, `web_docs_search`, or `web_search` shorten their output, the notice now names the line of the saved full output where the shown part ends, as in `Use read with offset=157 to continue.` The agent reads only the rest instead of the whole file again ([#771](https://github.com/mrclrchtr/supi/issues/771)).
- **Breaking:** a project's `web.firecrawlEnabled` applies only in a trusted project, because Firecrawl shares URLs with a third party and may consume credits. A project counts as trusted when Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; Pi trusts a project with only `.pi/supi/` without asking. For `web.webSearchEnabled`, an untrusted project can only turn it off. To keep project values in your own repository, run `/trust` in it once, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753)).
- `web_search` keeps its result under 12 KB, down from often 15 to 20 KB. It shows whole sources in provider order while they fit, writes the complete result to a file, and ends with a line such as `[Showing 3 of 8 sources, 5 omitted to stay under 12 KB. Full output: …]` ([#744](https://github.com/mrclrchtr/supi/issues/744)).
- `web_search` accepts `maxResults` (1 to 20) to return fewer sources, and `domains` (up to 10 host names) to return only sources from those domains and their subdomains, such as official docs, standards bodies, or statutes.

## [18.0.0]

- The `web_search` guideline names when to search the web: when the workspace and tools such as issue trackers or other CLIs cannot answer, for example current facts, standards, compatibility, or unfamiliar errors. The `web_docs_search` guideline prefers it for current docs of one specific library, framework, SDK, or tool.
- Turning **Web Search tool** on or off in `/supi-settings` now adds or removes `web_search` in the running session; `/reload` is no longer needed. Before, turning it off left `web_search` available until Pi reloaded.

## [14.1.0]

- `web_fetch_md` now says when a successful fetch probably did not return the page: an empty response body, or HTML that yields almost no text, as JavaScript-rendered pages do. The result starts with a notice that suggests `fetchMode: "firecrawl"`, and the structured result carries it as `notice`. Before, such a fetch looked like a short but valid page.
- `web_fetch_md` decodes pages with the charset their `Content-Type` header declares. Pages served as ISO-8859-1 or windows-1252 showed `�` in place of every umlaut and `§`.
- Minified JSON from `web_fetch_md` is written with one member per line, so `read` and grep can use it. A 106,000-character npm registry document on 4 lines was unreadable before. Values are not changed.

## [14.0.0]

- `web_fetch_md` now reads PDFs. It returns the text layer as Markdown with one `## Page N` section per page, instead of the raw PDF bytes. A PDF without a text layer (such as a scan), a password-protected or unreadable PDF, or one over 32 MB fails the call with a message that names the cause.
- `web_fetch_md` now saves PNG, JPEG, GIF, WebP, and BMP images to a temporary file and returns the path, so the agent can view the image with the `read` tool. Other binary content, such as archives, fails the call instead of returning bytes as text.
- `web_fetch_md` now returns SVG, RSS, Atom, and other XML as fenced source text. These were converted as HTML before, which often returned nothing.
- Fenced text from `web_fetch_md` now takes its language from the response content type when that names one, such as JSON or XML, and from the URL extension otherwise. A JSON API whose URL ends in `.js` is no longer labeled JavaScript.
- If Web Search is enabled and bx has no Brave API key, SuPi now warns at session start. The check is local: it reads `BRAVE_SEARCH_API_KEY` or runs `bx config show-key`, with no network request or quota use. `web_search` stays available, so a later `bx config set-key` works without `/reload`.
- `web_docs_search` now returns an empty result for any HTTP 404 from Context7 library search, following the updated Context7 SDK. Before, only the `no_libraries_found` 404 counted as no matches; other 404s failed the call.
- When bx fails because no API key is configured, `web_search` now names the missing key and how to set it, instead of suggesting a bx version problem.

## [13.0.0]

- `web_search` requests about half as much source text per search (a 4,096-token budget instead of the Brave default of about 8,192), so one search uses less of the context window. Results hold fewer sources; search again with a narrower query when the first results are not enough.
- Web tool output files are now written to one private per-user directory, `$TMPDIR/supi-<uid>/`, instead of a new `supi-*` directory per call. Identical content reuses one file. SuPi never deletes these files; the OS temp purge does ([#597](https://github.com/mrclrchtr/supi/issues/597)).

## [12.0.0]

- **Breaking:** Web tool parameters are camelCase, like every other SuPi tool. `web_fetch_md`: `output_mode` → `outputMode`, `fetch_mode` → `fetchMode`, `abs_links` → `absLinks`, `timeout_ms` → `timeoutMs`. `web_docs_search`: `library_name` → `libraryName`. `web_docs_fetch`: `library_id` → `libraryId`. Values such as `firecrawl_fallback` are unchanged. Update codemode scripts and saved prompts that pass the old names; they are now rejected as unknown fields.
- Codemode now lists the Web tools under a `web` namespace heading, so scripts can find them with `describeNamespace("web")` or `searchTools(query, { namespace: "web" })`. Every Web tool now declares audited `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` annotations, which permission extensions can read from `pi.getAllTools()`. They are read-only and open-world ([#582](https://github.com/mrclrchtr/supi/issues/582)).

## [11.4.0]

- Guides agents toward the library documentation tools for library and framework usage questions, while keeping web search available for issues, release notes, and news.

## [11.3.0]

- Provides its tools to SuPi Agent Runs and Reviewer Sessions when those packages request them.
- Added package-specific release notes for web fetching, search, and library documentation tools.
