# @mrclrchtr/supi-pi-patches

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-pi-patches)](https://www.npmjs.com/package/@mrclrchtr/supi-pi-patches)

SuPi Pi Patches is a Pi extension that adds prompt rules for recurring model mistakes with Pi's built-in tools. Each patch is a candidate for Pi itself and is removed here once Pi covers it.

The package is not part of the Recommended installer preset; select it individually.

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
| Multi-file reads | `read` and `bash` are active | Appends to the `read` rules: view several files or ranges with one `read` call each in the same turn, not with one `bash` call that chains `cat`, `sed -n`, `head`, or `tail`. |
| Scripted edits | `edit` and `bash` are active | Appends to the `edit` rules: change existing files with `edit`, not with `sed -i`, `perl -pi`, or a replace script. A script stays valid for the same mechanical change across many files. |

The added text is static for a session, so the prompt prefix stays cacheable. Pi's own rules stay in place. Pi renders the rules of a tool only in its native prompt; a custom system prompt (`--system-prompt`, `SYSTEM.md`) gets the `<shell>` section but not the two tool rules.

A handler that runs earlier and forces the complete system prompt (returns `systemPrompt`) hides these rules. The package then records a warning Debug event with source `supi-pi-patches`; read it with `@mrclrchtr/supi-debug`.

## Agent Runs and Reviewer Sessions

Child sessions of `@mrclrchtr/supi-agent` and `@mrclrchtr/supi-review` get the same patches without this package installed.

## API

```ts
import { registerPiPatches } from "@mrclrchtr/supi-pi-patches/api";
```

`registerPiPatches(pi)` registers every patch. Use it as an extension factory for a session that does not load this package's extension. Repeated registrations in one session are harmless.
