<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-pi-patches">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-pi-patches/assets/social-preview.png" alt="SuPi Pi Patches" width="100%">
  </a>
</div>

# @mrclrchtr/supi-pi-patches — Fixes for Pi's Built-in Tools

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-pi-patches)](https://www.npmjs.com/package/@mrclrchtr/supi-pi-patches)

The [Pi coding agent](https://github.com/earendil-works/pi) wastes fewer calls and tokens with its built-in `bash` and `codemode` tools: it knows which `sed -i` form your system accepts, skips habits that fail, uses the Jev classifier for questions over many texts, no longer floods its context with one very long output line, and cannot write back a file it read only in part. It also sees nonzero Bash exits and rejected Bash calls even when a `codemode` script succeeds.

| | |
|---|---|
| For | The agent: short prompt rules, Bash diagnostics in `codemode`, line limits on `bash` and `codemode` results, a guard on `write`, and two Codemode recovery tools. You: nothing to operate. |
| Context cost | ~80 tokens in every request while `bash` is active; ~30 more for the Codemode lookup hint and ~30 for its recovery tools; ~350 more when Jev is available to `codemode` ([details](#context-cost)) |
| Needs | Nothing. The Jev guidance needs OpenRouter credentials and Pi's `codemode` tool. |
| Status | Recommended release stack |

## Install

```bash
pi install npm:@mrclrchtr/supi-pi-patches
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## What it changes

Pi's own rules stay in place:

| Patch | Active when | What the agent gets |
| --- | --- | --- |
| `sed` flavor | `bash` is active and `sed --version` identifies GNU or BSD sed | A `<shell>` prompt section that names the `sed` flavor. For BSD sed (macOS) it also gives the `sed -i ''` form. The check runs once per Pi process with the shell path and command prefix of your `bash` settings. |
| Bash habits | `bash` is active | Three `bash` rules: a call starts in the working directory, so no leading `cd`; pick fields of single-line JSON with `jq`, not `head` or `tail`; `rg` skips hidden files unless called with `--hidden`. |
| Source lookup | `codemode` is active | Its tool description suggests locating relevant symbols or headings first and returning only the excerpts needed to answer the question. |
| Jev guidance | `codemode` is active and `openrouter/~typesafe/jev-latest` has credentials at session start | Two sentences after the `codemode` description: a question about which of many texts are of a kind is a classification to run with Jev on each full text, and Jev is fast and costs almost nothing. A short `<jev_classification>` section shows the `models.classify` call. |
| Bash diagnostics | A `codemode` script succeeds but a `bash` call exits with a nonzero code or is rejected | The call number across all tools in the script and the exit code or rejection status, without commands or output. Expected results such as `grep` finding no matches are reported without failing the script. |
| Long line limit | The agent calls `bash` directly | Every result line longer than 2,000 characters is cut and marked with the number of characters left out, plus a note on how to print a part of the line. Pi limits the lines and bytes of an output, but not the length of one line. Calls from a `codemode` script keep their full lines. The transcript shows the cut result. |
| Codemode preview | A script prints or returns a line longer than 2,000 characters | The preview keeps both ends of the line and marks how much was omitted. The agent can recover the full text from the file named in the result. If SuPi cannot save the text, it leaves Pi's result intact. Scripts still work with the original values. |
| Truncated write guard | `write` is called, directly or from a `codemode` script | A `write` is blocked when a line of its content is the continuation note of a shortened `read` result, such as `[2212 more lines in file. Use offset=31 to continue.]`. Such content was built from part of a file, and writing it would drop the rest. The reason suggests `edit` or a complete `read`. A note quoted inside other text does not count. |

The prompt text does not change during a session, so the prompt cache keeps working. The package never registers or turns on `codemode`.

### Codemode recovery

- `read_page` tells the agent where to continue reading a large text file. If one line is too large, it tells the agent to switch to a byte-range reader. Ordinary reads are unchanged.
- SuPi checks direct tool names before a simple sequence of calls runs, including calls in array literals passed to `Promise.all` or `Promise.allSettled`. It skips uncertain cases such as conditional branches and MCP tools that may still be connecting.
- `failed_script` retrieves the original script from the current session branch. The agent can check Pi's call statuses and the workspace before resuming. No call is undone or replayed.
- When Pi prints an empty rejection reason, SuPi identifies failed calls in script order without copying private paths or messages into the output.

## Why these patches

[The tool fallback benchmark](../../docs/ops/tool-fallback-bench.md) measured each patch with Sonnet 5.5, and the bash habits also with Haiku 5.5:

| Patch | Measured |
| --- | --- |
| `sed` flavor | Not measured: Pi's prompt does not name the platform, so the model cannot know which `sed -i` form works. |
| No leading `cd` | A leading `cd` drops from 20 of 36 commands to none for Sonnet and from 34 of 38 to 8 of 44 for Haiku. |
| `jq` for single-line JSON | Haiku reads the JSON with `jq` in every command instead of every second one; Sonnet does so without the rule. |
| `rg --hidden` | Without the rule 3 of 96 runs missed the file in a hidden directory; with it none of 96 did. |
| Source lookup | On a devkit source question, Sonnet 5.6 returned 22% fewer tool result characters at 17% lower cost across 32 pairs. Both variants passed every answer check. Most runs used Bash without calling Codemode. |
| Jev guidance | On 150 real issues 31 of 32 runs classify the full texts with Jev and find more of the wanted issues (F1 0.80 against 0.68) for about 3 ¢ more per run. On 43 short texts no run calls Jev. On 300 review comments runs call Jev without a better answer, 13 to 17 seconds slower. |
| Truncated write guard | Not measured: it blocks only content that holds Pi's own `read` note, which no complete file contains. A codemode rewrite of a 2,200-line changelog lost 1,788 lines this way. |
| Long line limit | A search in bundled code filled the result with 44 kB lines in 40 of 40 runs; with the limit in none, at about a quarter of the cost and with every task solved. |

Rules that measured no benefit are not in the package, for example rules that keep file work out of `bash`. A patch is removed when Pi covers it or a measurement no longer shows its benefit.

## Context cost

The package adds short prompt text and makes no model requests. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~80 tokens for the `bash` rules and the `<shell>` section while `bash` is active (~100 with BSD sed). ~30 more for the lookup hint while `codemode` is active. ~30 more for the recovery namespace in Codemode. ~350 more for the Jev guidance while `codemode` is active and Jev has OpenRouter credentials. |
| When used | Recovery adds a short hint on failure. Scripts choose which source or page text to return. Bash diagnostics add a heading and up to 10 status lines to a `codemode` result, plus a count of any further entries. A `bash` result with cut lines gets a note of about 40 tokens; the limit removes far more than it adds. A blocked `write` returns a reason of about 50 tokens |

The package has no settings. To drop the cost, uninstall it.

## Limits

- Pi adds tool rules and the tools list only to its own system prompt. With a custom system prompt (`--system-prompt`, `SYSTEM.md`) the agent gets the `<shell>` and `<jev_classification>` sections but not the `bash` rules or the hints on the `codemode` tool line. These hints are also absent while `codemode` is deferred.
- When another extension replaces the complete system prompt before this package runs, the rules can be missing from it. The package then records a warning debug event with source `supi-pi-patches`, which you can read with [`supi-debug`](../supi-debug/README.md).
- The `sed` section is left out when `sed` is neither GNU nor BSD sed, for example BusyBox.

## Agent Runs and reviews

Child sessions of [`supi-agent`](../supi-agent/README.md) and [`supi-review`](../supi-review/README.md) get the shared patches but not the Codemode recovery tools or preflight, also when this package is not installed, and the Jev guidance when they run with `codemode`.

## For extension authors

The `./api` export registers the shared patches in a session that does not load this package's extension, for example a child session. See [`src/pi-patches.ts`](src/pi-patches.ts).

```ts
import { registerPiPatches } from "@mrclrchtr/supi-pi-patches/api";
```

`registerPiPatches(pi)` works as an extension factory. Repeated registrations in one session are harmless.
