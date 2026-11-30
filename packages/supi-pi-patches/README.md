# @mrclrchtr/supi-pi-patches

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-pi-patches)](https://www.npmjs.com/package/@mrclrchtr/supi-pi-patches)

SuPi Pi Patches is a Pi extension that adds prompt rules for recurring model mistakes with Pi's built-in tools and guidance for Pi's `codemode` tool. Each patch is a candidate for Pi itself and is removed here once Pi covers it.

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

The extension registers no tool, command, or setting. It changes the system prompt in `before_agent_start` hooks:

| Patch | Active when | Effect |
| --- | --- | --- |
| `sed` flavor | `bash` is active and `sed --version` identifies GNU or BSD sed | Adds a `<shell>` section with the matching `sed -i` syntax. The probe runs once per process through the bash tool's `shellPath` and `shellCommandPrefix`. |
| File tools | `bash`, `read`, and `edit` are active | Appends two rules to the `bash` rules: never run `cat`, `head`, `tail`, `sed`, or `perl` on a file of the repository; view files only with `read` and change them only with `edit`. A script stays valid for one replacement rule applied unchanged across many files. Without `edit`, one rule covers viewing only. |
| Bash habits | `bash` is active | Appends three rules to the `bash` rules, after the file tool rules: a call starts in the working directory, so no leading `cd`; pick fields of single-line JSON with `jq` instead of `head` or `tail`; and `rg` needs `--hidden` for hidden directories, exits 1 without a match, prints help for `-h`, and omits filenames with `-I`. |
| Scripts | `codemode` is active as well | Appends to the `codemode` rules: scripts, in `codemode` or in `bash`, never view or change files of the repository. |
| Codemode guidance | `codemode` is active | Replaces Pi's single `codemode` rule with four: use `codemode` as a reduction boundary for verbose sources and for chained calls, call single tools directly, and check success fields. While `openrouter/~typesafe/jev-latest` has credentials, checked at session start, adds a fifth rule to classify many items with Jev instead of regex or keyword heuristics, and a short `<jev_classification>` section with the `models.classify` call shape and answer types. |

The added text is static for a session, so the prompt prefix stays cacheable. Pi's own rules stay in place, except the `codemode` rule that the codemode guidance replaces. Pi renders the rules of a tool only in its native prompt; a custom system prompt (`--system-prompt`, `SYSTEM.md`) gets the `<shell>` section but not the tool rules.

The wording and the owning tool of the file tool rules are measured in [the tool fallback benchmark](../../docs/ops/tool-fallback-bench.md); a preference ("use read instead of cat") had no effect there, and small changes to the wording lost most of it.

A handler that runs earlier and forces the complete system prompt (returns `systemPrompt`) hides these rules. The package then records a warning Debug event with source `supi-pi-patches`; read it with `@mrclrchtr/supi-debug`.

The codemode guidance only changes the prompt of Pi's own `codemode`; the package never registers or activates `codemode`. It replaces exactly the rule of the Pi version it was written for. When an installed Pi has different `codemode` rules, they stay next to the SuPi rules, and the package warns once per session, as a notification or, without a UI, as a warning Debug event.

## Agent Runs and Reviewer Sessions

Child sessions of `@mrclrchtr/supi-agent` and `@mrclrchtr/supi-review` get the same patches without this package installed, and the codemode guidance when they run with `codemode`.

## API

```ts
import { registerPiPatches } from "@mrclrchtr/supi-pi-patches/api";
```

`registerPiPatches(pi)` registers every patch. Use it as an extension factory for a session that does not load this package's extension. Repeated registrations in one session are harmless.
