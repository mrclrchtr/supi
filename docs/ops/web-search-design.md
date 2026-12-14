# Web Search design investigation

Status: implemented and verified against the user-confirmed design.

## Provider selection

The investigation below describes the original Brave path. `web.webSearchProvider` now selects Brave (default) or Exa globally or in a trusted project. Only the selected provider receives queries, including in child sessions. Never retry with another provider.

Exa needs `EXA_API_KEY`, not `bx`. The [Search API](https://exa.ai/docs/reference/search) receives the query, result limit, optional domain list and UTC publication window. Its highlights become Source Excerpts. Both providers use the same local output budget.

## Agreed scope

- Extend `packages/supi-web` with `web_search` for the main session only.
- Return titles, source URLs, and Source Excerpts. Do not generate an answer.
- Use the installed `bx` executable.
- Add an optional `domains` allow-list that maps to `bx --include-site` (#744; this reverses the original "no domain-filter fields" decision).
- Request a fixed total budget of 4,096 tokens (`--max-tokens`). Leave the other search size parameters unset. See [Result size](#result-size).
- Do not switch to another search operation after failure.
- Omit the tool when `bx` is missing. Warn the user when the setting enables the tool but `bx` is missing.
- Keep skill visibility under separate user control. Do not delete or automatically suppress the `bx` skill.
- Expose optional `freshness` with the documented Brave values through `bx --extra`.
- Return whole sources inline up to a 12 KB budget, with complete formatted output in a file when a source is omitted or cut (#744). See [Result size](#result-size).
- Enable Web Search by default. Apply settings and availability changes on `/reload`, not through live tool activation.
- Do not add SuPi retries. Use one bx invocation per tool call and retain bx request behavior.
- Fail on malformed required result data. Accept additional fields and missing optional metadata. Do not return an implicit partial result.
- Require deterministic tests. A live Brave smoke test is optional and is not a test-suite requirement.

Domain terms: [supi-web glossary](../../packages/supi-web/GLOSSARY.md).

## Freshness support

Verified against bx 1.5.0 when the tool was built; the flag row was rechecked against bx 1.8.0.

| Question | Verified finding | Source |
| --- | --- | --- |
| Does the context endpoint support freshness? | Yes. It accepts `pd`, `pw`, `pm`, `py`, or `YYYY-MM-DDtoYYYY-MM-DD`. | [Brave service documentation](https://api-dashboard.search.brave.com/documentation/services/llm-context#freshness), [endpoint reference](https://api-dashboard.search.brave.com/api-reference/ai/llm_context/get#parameter-freshness) |
| What does freshness mean? | Brave uses the most relevant date reported by the content, such as its publication or last modification date. This is not a strict publication-date guarantee. | Same references |
| Does `bx context` have a named freshness flag? | Not before bx 1.8.0, which adds `--freshness`. SuPi keeps `--extra freshness=` so bx 1.5.0 to 1.7.x still work. | [1.5.0 source](https://github.com/brave/brave-search-cli/blob/v1.5.0/src/main.rs#L651-L741), [1.8.0 source](https://github.com/brave/brave-search-cli/blob/v1.8.0/src/main.rs#L759-L869) |
| Can bx send the documented parameter? | Yes. Its documented `--extra KEY=VALUE` interface adds parameters to the POST body. `cmd_context` merges these values before it calls `/res/v1/llm/context`. | [CLI documentation](https://github.com/brave/brave-search-cli/blob/v1.5.0/README.md#extra-parameters-and-custom-endpoints), [context request code](https://github.com/brave/brave-search-cli/blob/v1.5.0/src/main.rs#L1729-L1790) |

Supported command shape for a freshness-filtered search:

```sh
bx context --extra freshness=pw -- 'Node.js release changes'
```

This uses a documented CLI interface and a documented service parameter. It does not require scraping dates, rewriting queries, or switching to `bx web`.

## Defaults and result compatibility

- `bx 1.5.0` leaves omitted source and token fields out of the context request. The service selects its defaults. [Source](https://github.com/brave/brave-search-cli/blob/v1.5.0/src/main.rs#L1729-L1790).
- Brave currently documents defaults of 20 considered search results, 20 returned URLs, about 8,192 total tokens, and 4,096 tokens per URL. These are observations, not proposed SuPi constants. [Source](https://api-dashboard.search.brave.com/documentation/services/llm-context#parameters).
- The main result data is `grounding.generic[]`, with `url`, `title`, and `snippets[]`. Snippets can contain text or JSON-serialized structured data. [Source](https://api-dashboard.search.brave.com/documentation/services/llm-context#response-format).
- Source date metadata can be empty. The current service documentation describes four positions in `sources[url].age`; the older local skill example shows three. A reader must not require one fixed array length. [Source](https://api-dashboard.search.brave.com/documentation/services/llm-context#response-fields).
- The existing package helper preserves full Markdown in a temporary file when inline output exceeds Pi's standard 2,000-line or 50 KB limit. This changes result delivery, not the search request. [Source](../../packages/supi-web/src/tool/result.ts).

## Settings and availability

- This change adds the Web Search enabled flag to `supi-web`, which had no settings contribution before this change. [Settings registration](../../packages/supi-web/src/settings-registration.ts), [manifest](../../packages/supi-web/package.json).
- A small enabled-flag example exists in [supi-context settings registration](../../packages/supi-context/src/settings-registration.ts).
- Settings actions can return a user-facing warning through `SettingsApplyResult.notice`. [Interface](../../packages/supi-core/src/settings/settings-registry.ts).
- Adding shared settings requires a runtime and bundled dependency on `supi-core`. This library-only package has no extension entry to forward.
- Installed Pi 0.86.1 docs, `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` under `pi.registerTool`, permit registration at startup or later. They specify `pi.setActiveTools()` for activation changes. Changes must preserve unrelated active tools.
- Agent Runs and reviewers do not inherit all parent extension tools. Their fixed capability sets remain unchanged in this scope. [Agent decision](../../packages/supi-agent/docs/adr/0002-use-a-fixed-child-capability-set.md), [Review decision](../../packages/supi-review/docs/adr/0007-run-direct-reviewers-in-frozen-workspaces.md).

## Approved implementation contract

### Agent interface

```ts
web_search({
  query: string,
  freshness?: string,
  maxResults?: number, // 1-20
  domains?: string[], // 1-10 host names
})
```

- Reject empty queries. Do not rewrite queries to simulate source or date filters.
- Accept only documented freshness codes or a valid ordered date range. Do not expose raw CLI flags, `extra`, Goggles rules, endpoint overrides, or credentials as tool arguments.
- Pass `maxResults` as `--max-urls` and also keep at most that many sources locally.
- Accept only bare host names in `domains` (lowercased, deduplicated; no scheme, path, port, wildcard, or Goggles syntax) and pass each as `--include-site`. bx turns them into a Goggle that keeps only those domains and their subdomains ([source](https://github.com/brave/brave-search-cli/blob/v1.8.0/src/main.rs#L1615-L1629)); the flags exist since bx 1.5.0.
- Run explicit `bx context` with an argument array, not shell interpolation. Put the query after `--` so a leading hyphen cannot become an option.
- Add `--extra freshness=<value>` only when the caller supplied the Freshness Filter.
- Pass `--max-tokens 4096`. Leave count, per-URL token, and relevance settings unset; leave the URL limit unset unless the caller passes `maxResults`.
- Use normal bx environment/configuration handling. Do not add a second credential store, auto-install the binary, or override its configured request timeout.
- Propagate cancellation to the process. Do not add retries or switch search operations.

### Results and errors

- Return compact Markdown with each source title, URL, and its Source Excerpts. Preserve snippet text and provider order; do not generate summaries or apply a second relevance filter.
- Use one introduction, short source dates below titles, and blank lines between quoted excerpts. Do not repeat excerpt labels.
- Treat source content as untrusted data, not instructions.
- Treat dates as optional provider-reported source metadata, not verified publication dates. Do not require a fixed date-array length.
- Validate the result envelope and required source fields. Ignore unknown fields. Malformed required data is a tool failure, not an empty result.
- A valid empty source list is a successful search with no matching source excerpts.
- Keep whole sources in provider order within the 12 KB inline budget, always at least the first; cut a larger first source, at a line boundary when that keeps at least half of the budget. On any omission or cut, write the complete Markdown to a file and end the text with the shown, total, and omitted counts and the file path. `structuredContent` keeps every source.
- Throw for execution failures, invalid output, authentication/plan errors, rate limits, and service failures. Report safe next steps without exposing keys or unrestricted process diagnostics.

### Settings and lifecycle

- Add a Web Search enabled flag to the package's settings contribution. Default: enabled.
- Preserve normal global/project scope behavior.
- Evaluate the effective setting and bx availability when extensions load or reload. Register `web_search` only when enabled and bx is available.
- When enabled but bx is missing, warn the user and keep the tool absent. Keep the configured preference enabled; absence must not overwrite it.
- Settings changes report that `/reload` is required. Enabling while bx is missing also produces the requested warning. Do not change active tools before reload.
- Keep warnings in human-facing channels. Do not add missing-setup instructions to the model's system prompt.
- Do not make a network request to test credentials at startup. A present binary does not prove valid credentials or plan access; these failures remain call-time errors.
- After registration, check locally for a configured key: a non-empty `BRAVE_SEARCH_API_KEY`, or exit 0 from `bx config show-key` (exit 2 means none). Warn when no key exists, but keep `web_search` registered because bx rereads its config per call. Treat any other check result as unknown and stay silent. When `bx context` exits 2, run the same check to report a missing key instead of a usage error; never read stderr for this.
- Keep the existing web tools independent. Do not change Agent or Review capability sets or the bx skill preference.

### Package structure and verification

- Follow the existing per-tool layout under `packages/supi-web/src/tool/web_search/`.
- Keep bx process handling and response parsing behind a small internal interface. Do not add a general provider framework.
- Reuse the package's result handling and rendering patterns.
- Add and bundle the shared settings dependency as required by the package conventions.
- Test query/freshness arguments, the fixed token budget, leading-hyphen queries, successful and empty results, malformed data, additional fields, optional dates, cancellation, exit failures, missing bx, scoped settings, reload behavior, warnings, and file overflow.
- Use a fake executable for deterministic integration tests. A local HTTP capture can verify the installed bx request without Brave credentials or quota use.
- Run `pnpm verify:ai` for implementation changes. Documentation-only interview updates do not require it.

## Final confirmation

The user confirmed this contract and requested implementation. The user later requested live checks after `/reload`. Personal bx skill preferences remain unchanged.

## Verification record

- `pnpm verify:ai` passed: lint, typecheck, skill checks, 3,740 tests passed, 2 tests skipped, and all 21 package tarballs verified.
- The focused `supi-web` suite passed all 148 tests.
- Independent review findings were checked and fixed: renderer coverage, root schema/prompt test registration, and the README tool count.
- Regression tests cover exact preservation of JSON-formatted snippets, UTF-8 text split across process-output chunks, and compact excerpt formatting.
- Live tool calls confirmed ordinary search, weekly freshness, custom date ranges, leading-hyphen queries, empty results, invalid-input rejection, and search-to-page-fetch use.
- A live call after the final reload confirmed one introduction, short source dates, and separate quoted excerpts without repeated labels.
- An unfiltered Node.js search returned an outdated release table. Fetching the same URL returned the current table. Search excerpts are not a guarantee of current page content.
- The bx skill preference and personal configuration were not changed.

## Result size

The first version left every size parameter unset. Session logs later showed the cost of the service default:

| Measure (96 calls, 14 days, all projects) | p10 | Median | p90 |
| --- | --- | --- | --- |
| Result characters | 20,476 | 32,117 | 36,119 |
| Sources | 16 | 29 | 38 |

- A source had a median of 837 characters; the first ten sources held 46% of a result. No result reached the 50 KB limit, so nothing was truncated.
- `web_search` produced more result characters than every other SuPi tool, at about 30,000 per call.
- One live query compared budgets: default 28 sources / 26,672 characters, `--max-tokens 4096` 17 / 12,962, `--max-tokens 2048` 11 / 5,855. The leading sources were largely the same in each run.

Decision: pass `--max-tokens 4096` (`WEB_SEARCH_MAX_TOKENS`). There is no caller parameter for it; agents never set the optional `freshness` in those 96 calls.

Limits: the comparison is one query and does not measure answer quality. Re-measure result size and the share of repeated `web_search` calls after the change.

### Inline budget (#744)

A later session still spent most of its context on search output, and most returned sources were never used. One live query (GDPR Article 28) compared request options with `--max-tokens 4096`:

| Request | Sources | Excerpt characters |
| --- | --- | --- |
| current | 11 | 17,462 |
| `--max-urls 6` | 6 | 18,857 |
| `--max-tokens-per-url 512` | 13 | 16,743 |
| `--threshold strict` | 11 | 17,462 |
| `--max-tokens 2048` | 4 | 8,839 |

- A URL limit alone does not shrink the result: Brave fills the token budget with fewer sources. Brave recommends sizing context with `maximum_number_of_tokens` only, and calls the budget approximate ([service documentation](https://api-dashboard.search.brave.com/documentation/services/llm-context#context-size-guidelines), [endpoint reference](https://api-dashboard.search.brave.com/api-reference/ai/llm_context/get)).
- Brave removed the snippet-count parameters ([changelog 2026-07-31](https://api-dashboard.search.brave.com/documentation/services/llm-context#changelog)), so a per-source excerpt limit would be a local second filter. It was not added.
- Agents rarely set optional parameters, so the default must bound the size.

Decision: keep the 4,096-token request so the full-output file holds the whole provider result, and bound the model-visible text, notice included, locally at 12 KB (`WEB_SEARCH_INLINE_MAX_BYTES`) by whole sources. `maxResults` and `domains` are optional caller filters on top. `structuredContent` keeps every source; `details.omittedSourceCount` feeds the transcript summary only.

Verification: unit and integration tests cover `maxResults` and `domains` arguments and validation, the local `maxResults` cap, whole-source selection, the byte and line limits, a cut oversized first source, and the full-output file. A live run of the GDPR query returned 9,930 bytes with 3 of 8 sources shown; with `maxResults: 3` and two EU domains it returned only `edpb.europa.eu` and `eur-lex.europa.eu` sources.

## Evidence limits

- Live Brave requests used the existing bx setup; no credential or personal bx configuration was inspected.
- Live checks did not cover missing-binary warnings, settings transitions, cancellation, overflow files, or visual terminal rendering. Automated tests cover these paths where applicable.
- The API documentation at `api.search.brave.com/app/documentation/context` returned HTTP 403. The public `api-dashboard.search.brave.com` service documentation and endpoint reference were accessible.
