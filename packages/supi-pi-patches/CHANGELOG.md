# Changelog

## [16.1.0]

- New package for prompt rules that correct recurring model mistakes with Pi's built-in tools. It takes over the `<shell>` system prompt section from `@mrclrchtr/supi-agent` and `@mrclrchtr/supi-review`: with `bash` active, the model learns whether `sed` is GNU sed or BSD sed (`sed -i '' ...`). The GNU line no longer shows a command. Install this package to keep the section in the main session; Agent Runs and Reviewer Sessions get it without it.
- With `bash` active, its rules gain three usage hints: no leading `cd` into the working directory, `jq` instead of `head` or `tail` for single-line JSON, and the `rg` behaviors that cost a retry (`--hidden`, exit code 1 without a match, `-h`, `-I`).
- With `codemode` active, four rules replace Pi's single `codemode` rule: use scripts to reduce verbose output and chain dependent calls, call single tools directly, and check success fields. While `openrouter/~typesafe/jev-latest` has credentials, a fifth rule says to classify many items with Jev instead of keyword heuristics, and a short `<jev_classification>` section shows how to call it. The package never registers or activates `codemode`. Agent Runs and Reviewer Sessions with `codemode` get the same guidance.
