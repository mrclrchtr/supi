# Changelog

## [22.1.0]

- When Codemode is active, its tool description now asks the agent to locate relevant symbols or headings before returning excerpts.

## [22.0.0]

- Codemode previews keep both ends of lines longer than 2,000 characters and link to the full text. Scripts still use the original values.

- When a Codemode script fails, the recovery hint now distinguishes discarded `store()` changes from completed tool calls that still took effect.

- Long Bash lines no longer show half an emoji when the preview ends inside a UTF-16 surrogate pair.

## [20.3.0]

- Successful Codemode scripts now report nonzero Bash exits and rejected Bash calls by call number across all tools, without revealing commands or output ([#816](https://github.com/mrclrchtr/supi/issues/816)).

- Codemode scripts can page text with `read_page` and retrieve failed source with `failed_script`. SuPi checks simple tool calls (including direct calls in `Promise.all` and `Promise.allSettled` arrays) before execution and flags failed calls when Pi prints empty rejection reasons.

## [20.2.0]

- A `write` whose content contains, on a line of its own, the continuation note of a shortened `read` result, such as `[2212 more lines in file. Use offset=31 to continue.]`, is blocked with a reason that suggests `edit` or a complete `read`. Before, a codemode script that read a large file, changed one part, and wrote it back silently cut the file after the part `read` showed (2,000 lines or 50 KB). Calls from codemode scripts, Agent Runs, and Reviewer Sessions are checked too.

## [16.1.0]

- New package for prompt rules that correct recurring model mistakes with Pi's built-in tools. It takes over the `<shell>` system prompt section from `@mrclrchtr/supi-agent` and `@mrclrchtr/supi-review`: with `bash` active, the model learns whether `sed` is GNU sed or BSD sed (`sed -i '' ...`). The GNU line no longer shows a command. Install this package to keep the section in the main session; Agent Runs and Reviewer Sessions get it without it.
- With `bash` active, its rules gain three usage hints: no leading `cd` into the working directory, `jq` instead of `head` or `tail` for single-line JSON, and `--hidden` for `rg` to search hidden files and directories.
- With `codemode` active and credentials for `openrouter/~typesafe/jev-latest`, the description of `codemode` in the tools section gains a hint that asking which of many texts are of a kind is a classification to run with Jev, and a short `<jev_classification>` section shows how to call it. Pi's own `codemode` rule stays. The package never registers or activates `codemode`. Agent Runs and Reviewer Sessions with `codemode` get the same guidance.
- Results of direct `bash` calls keep at most 2000 characters per line. A longer line is cut and marked, and a note says how to print a part of it. `bash` calls from a `codemode` script are not cut. Agent Runs and Reviewer Sessions get the same limit.
- When another extension forces the whole system prompt from `before_agent_start` and the `<shell>` section is lost, a warning debug event records it, visible through the `debug` tool ([#704](https://github.com/mrclrchtr/supi/issues/704)).
