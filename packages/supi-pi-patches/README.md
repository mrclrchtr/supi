# @mrclrchtr/supi-pi-patches

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-pi-patches)](https://www.npmjs.com/package/@mrclrchtr/supi-pi-patches)

SuPi Pi Patches is a Pi extension that adds prompt rules for recurring model mistakes with Pi's built-in tools, a hint to the Jev classifier in Pi's `codemode` tool, and a limit for very long lines in `bash` results. Each patch is a candidate for Pi itself and is removed here once Pi covers it.

The package is part of the Recommended installer preset.

## Install

```bash
pi install npm:@mrclrchtr/supi-pi-patches
```

If Pi is open, run `/reload` after installation.

For local development:

```bash
pi install ./packages/supi-pi-patches
```

## What it adds

The extension registers no tool, command, or setting. It changes the system prompt in `before_agent_start` hooks and `bash` results in a `tool_result` hook:

| Patch | Active when | Effect |
| --- | --- | --- |
| `sed` flavor | `bash` is active and `sed --version` identifies GNU or BSD sed | Adds a `<shell>` section that names the `sed` flavor; for BSD sed it also gives the `sed -i` syntax. The probe runs once per process through the bash tool's `shellPath` and `shellCommandPrefix`. |
| Bash habits | `bash` is active | Appends three rules to the `bash` rules: a call starts in the working directory, so no leading `cd`; pick fields of single-line JSON with `jq` instead of `head` or `tail`; and `rg` needs `--hidden` for hidden directories, exits 1 without a match, prints help for `-h`, and omits filenames with `-I`. |
| Jev guidance | `codemode` is active and `openrouter/~typesafe/jev-latest` has credentials, checked at session start | Appends one sentence to the description of `codemode` in the tools section: to judge many texts by meaning, classify each full text with Jev in the script that fetches them, with the reasons (cost, reading saved, better than titles). Adds a short `<jev_classification>` section with the `models.classify` call shape and answer types. |
| Long line limit | The model calls `bash` directly | Cuts every line of the result at 2000 characters, marks it with the number of characters left out, and appends a note that says how to print a part of such a line. Pi's `bash` limits lines and bytes of an output but not the length of a line, so one line of minified code can fill the result. Calls from a `codemode` script keep their full lines. The transcript shows the cut result. |

The added text is static for a session, so the prompt prefix stays cacheable. Pi's own rules stay in place. Pi renders the rules of a tool only in its native prompt; a custom system prompt (`--system-prompt`, `SYSTEM.md`) gets the `<shell>` and `<jev_classification>` sections but neither the tool rules nor the tools section, so the Jev reference is present without the sentence that says when to use it. The same holds while `codemode` is deferred.

The prompt patches state facts about the tools and leave the choice of tool to the model. [The tool fallback benchmark](../../docs/ops/tool-fallback-bench.md) decided what the package does not add: rules that kept file work out of `bash` cost more calls and tokens without solving more tasks, and rules that replaced Pi's `codemode` rule made scripts return more and cost more.

A handler that runs earlier and forces the complete system prompt (returns `systemPrompt`) hides these rules. The package then records a warning Debug event with source `supi-pi-patches`; read it with `@mrclrchtr/supi-debug`.

The Jev guidance only changes the prompt of Pi's own `codemode`; the package never registers or activates `codemode`.

## Agent Runs and Reviewer Sessions

Child sessions of `@mrclrchtr/supi-agent` and `@mrclrchtr/supi-review` get the same patches without this package installed, and the Jev guidance when they run with `codemode`.

## API

```ts
import { registerPiPatches } from "@mrclrchtr/supi-pi-patches/api";
```

`registerPiPatches(pi)` registers every patch. Use it as an extension factory for a session that does not load this package's extension. Repeated registrations in one session are harmless.
