![SuPi — extensions for the Pi coding agent](assets/social-preview.png)

# SuPi — Extension Stack for the Pi Coding Agent

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers)
[![License](https://img.shields.io/github/license/mrclrchtr/supi)](LICENSE)
[![Tweet](https://img.shields.io/twitter/url/http/shields.io.svg?style=social)](https://twitter.com/intent/tweet?text=SuPi%20is%20an%20open-source%20extension%20stack%20for%20the%20Pi%20coding%20agent%3A%20LSP%20%2B%20Tree-sitter%20code%20intelligence%2C%20semantic%20refactoring%2C%20code%20review%2C%20web%20docs%2C%20and%20more&url=https%3A%2F%2Fgithub.com%2Fmrclrchtr%2Fsupi&hashtags=pi,codingagent)

SuPi (short for **Super Pi**) is an open-source TypeScript extension stack for the [Pi coding agent](https://github.com/earendil-works/pi). It adds LSP and Tree-sitter code intelligence, semantic refactoring, parallel code review, web and Context7 documentation access, structured ask-user forms, scoped skill controls, quick skill input, and context/session observability.

Install the recommended stack or pick only the packages you need. You keep prompting Pi normally; SuPi gives the agent additional tools and context it can use directly.

**If SuPi helps you, [give the repository a star on GitHub](https://github.com/mrclrchtr/supi/stargazers). Stars help other Pi users find the project.**

> Packages marked beta are the fastest-moving parts of the stack and may change between major releases.

## The key difference: LSP + AST for the agent

Most coding agents can read files and search text. [`@mrclrchtr/supi-code-intelligence`](packages/supi-code-intelligence/README.md) gives Pi direct, model-callable access to two complementary sources of code intelligence:

- **Language servers (LSP)** provide types, definitions, references, implementations, diagnostics, workspace symbols, and semantic refactoring.
- **Tree-sitter ASTs** provide syntax, outlines, source structure, structural search, and outgoing calls.

The agent receives focused `code_*` tools for workspace orientation, precise symbol inspection, relationship analysis, code-aware search, live health, and safe refactor previews. Results disclose their evidence and say when semantic or structural analysis is unavailable instead of silently guessing. Workspace navigation can also include [consent-gated Gradle 9 build structure](packages/supi-code-intelligence/README.md#consent-gated-gradle-observations), separately authorized behind Pi project trust.

Tree-sitter support is bundled. Full LSP features require the matching language-server binary on `PATH`; see the [Code Intelligence setup and screenshots](packages/supi-code-intelligence/README.md#language-support).

[![Code Intelligence showing LSP references and AST calls][code-intelligence]][code-intelligence]

[See all Code Intelligence screenshots →](packages/supi-code-intelligence/README.md#see-it-in-action)

## What else your agent gets

- **Web access built for agents** — [`supi-web`](packages/supi-web/README.md) reads public pages as Markdown (source Markdown first, readable content from HTML, PDF text), searches the web with the Brave Search CLI, and fetches current library docs from Context7. Long pages go to temporary files instead of flooding the context window.
- **Focused library docs** — search Context7 for the right project and version, then retrieve documentation narrowed to the current task.
- **Structured decisions** — ask you focused choice or text questions through a keyboard-driven form with [`supi-ask-user`](packages/supi-ask-user/README.md).
- **Review workflows** — run independent, inspection-only reviews of exact Git targets with [`supi-review`](packages/supi-review/README.md).
- **Delegated Agent Runs** — let the agent hand tasks to child agents with their own context, in the background or in parallel worktrees, and check a plan with `/supi-plan-critique` through [`supi-agent`](packages/supi-agent/README.md).
- **Operational awareness** — inspect context pressure, cache history and forensics, and SuPi debug events with `supi-context` and `supi-debug`. Pi owns live cache statistics and cache-miss notices.
- **Repository guidance** — maintain `CLAUDE.md` and `AGENTS.md` files with the `claude-md-improver` and `claude-md-revision` skills: `npx skills add mrclrchtr/supi -a pi --skill claude-md-improver claude-md-revision`.
- **Skills on your terms** — use [`supi-skills`](packages/supi-skills/README.md) to choose, globally or per project, whether Pi can select each skill automatically, whether only you can start it, or whether it is disabled. Type `$` to search and start installed skills without remembering their full command names.
- **Session polish** — use [`supi-extras`](packages/supi-extras/README.md) to choose session-only tool visibility and, with `supi-skills`, skill visibility. It also adds compact `codemode` rows that summarize nested tool calls, prompt stashing, a Block Menu to copy code blocks, activity indicators, shortcuts, and a default `bash` timeout.

## Install

After any installation, run `/reload` or restart Pi.

### Select packages and scopes

Install Pi and make sure `pi` is on `PATH`. Open Pi in the target project and use `/trust` to save project approval. Then run the [SuPi installer](packages/supi-installer/README.md):

```sh
npx @mrclrchtr/supi-installer@latest
```

Each package row has **Project** and **Global** checkboxes. They represent direct declarations in those scopes, not whether a capability is active. Choose packages, press Enter to review additions and removals, then press `y` to confirm.

- `r`: replace the focused column with the Recommended release stack.
- `a`: select All current packages in that column, including beta packages, DevTools, Consulting, and Prompt Improver.
- `c`: clear editable declarations in that column.

To target another project directory:

```sh
npx @mrclrchtr/supi-installer@latest --project /path/to/project
```

The installer requires saved project trust even for global-only work. It never grants trust or installs Pi. Clearing Project does not disable a global declaration. Removal keeps user data. If a scope move fails, source removal can still run; review the failure warning before confirmation.

> Pi extensions run with your user permissions. Review packages before installing them.

### One package

Every extension package is independently installable:

```bash
pi install npm:@mrclrchtr/supi-code-intelligence
```

```bash
pi install npm:@mrclrchtr/supi-web
```

## Package catalog

Every extension package installs alone with `pi install npm:@mrclrchtr/<package>`, so you can take one package and leave the rest. The tables answer three questions for each package:

- **What it is for.**
- **For:** who uses it. *Agent* packages give the model tools or prompt rules. *You* packages add commands and terminal UI.
- **Every request:** the estimated tokens that the package adds to each request with default settings. [Context cost](#context-cost) explains the estimate.

### Release stack

The installer's Recommended selection. Together these packages add about 5,450 tokens to every request, two thirds of that for Code Intelligence.

| Package | What it is for | For | Every request |
|---|---|---|---|
| [`supi-code-intelligence`](packages/supi-code-intelligence/README.md) | The agent navigates code by symbol, finds references and implementations, checks diagnostics, and previews and applies semantic refactors, backed by language servers and Tree-sitter | Agent | ~3,750 tokens, plus a workspace overview of at most 2,000 tokens in the first turn |
| [`supi-web`](packages/supi-web/README.md) | The agent reads public web pages as Markdown, searches the web, and fetches library documentation from Context7 | Agent | ~1,000 tokens |
| [`supi-ask-user`](packages/supi-ask-user/README.md) | The agent asks you a focused question in a keyboard form instead of guessing | Agent | ~600 tokens |
| [`supi-pi-patches`](packages/supi-pi-patches/README.md) | Fewer wasted calls and tokens with Pi's built-in `bash` and `codemode`: the right `sed -i` form, fewer failing shell habits, Jev for questions over many texts, and no context flooded by one very long output line | Agent | ~80 tokens while `bash` is active; ~350 more when Jev is available to `codemode` |
| [`supi-extras`](packages/supi-extras/README.md) | You choose which tools and skills the model sees in a session, read `codemode` scripts as short call lists, stash prompts, copy code blocks, and see Git and session state in the footer; a default `bash` timeout stops hung commands | You | ~20 tokens for the timeout rule |
| [`supi-context`](packages/supi-context/README.md) | Shows what fills your context window: `/supi-context` attributes tokens to tools, prompt sections, and files | You | None; the opt-in `context_report` tool adds ~200 tokens |
| [`supi-settings`](packages/supi-settings/README.md) | Change the project and global settings of all SuPi packages in one screen, `/supi-settings`; `/skill:supi-setup` audits your SuPi setup | You | None |
| [`supi-skills`](packages/supi-skills/README.md) | Choose for each skill whether Pi can select it, only you can start it, or it is off; type `$` to start a skill | You | None; skills you hide from the model leave the prompt |
| [`supi-prompt-suggestions`](packages/supi-prompt-suggestions/README.md) | Suggests your next prompt as ghost text in the editor after each agent run, so you can accept it with one key | You | None; after you select a suggestion model, one request of at most ~2,250 tokens to that model after each agent run |

### Adapted skills

The root [`skills/`](skills) catalog contains patched SuPi-compatible editions of third-party skills and SuPi-owned skills. Install only the skills you need:

```bash
npx skills add mrclrchtr/supi -a pi --skill code-review commit
```

The `claude-md-improver` and `claude-md-revision` skills (formerly `@mrclrchtr/supi-claude-md`) audit and revise `CLAUDE.md` and `AGENTS.md` files. For Pi extension development, the `pi-tui-design` skill helps build Pi TUI components.

### DevTools

Not part of the Recommended release stack. Select these packages individually, use All in the installer, or install them separately:

| Package | What it is for | For | Every request |
|---|---|---|---|
| [`supi-debug`](packages/supi-debug/README.md) | Find out why SuPi or a session misbehaved: debug events, prompt-cache history and forensics, and tooling feedback after a task with `/supi-tooling-retro` | You and the agent | ~300 tokens; the opt-in tools add ~450 (`tui_render`) and ~350 (`cache_forensics`) |

### Beta additions

Select beta packages individually or use All in the installer. Consulting is opt-in and is not part of Recommended:

| Package | What it is for | For | Every request |
|---|---|---|---|
| [`supi-review`](packages/supi-review/README.md) | The agent starts independent, inspection-only code reviews of an exact Git target; `/supi-review` starts one yourself | You and the agent | ~1,250 tokens (~200 shared with `supi-agent`); opt-in ~350 for reviewer replay; Reviewer sessions use their own context |
| [`supi-agent`](packages/supi-agent/README.md) | The agent delegates work to child agents with their own context, in the background or in parallel worktrees; `/supi-plan-critique` lets an independent agent check a plan | You and the agent | ~1,200 tokens (~200 shared with `supi-review`); Agent Runs use their own context |
| [`supi-consulting`](packages/supi-consulting/README.md) | The agent asks Google Antigravity, an independent agent on another model, for a second opinion or web research, and sees which sources it really read | Agent | ~550 tokens, only while a signed-in Antigravity CLI is available; each Consultation is a separate Antigravity run |
| [`supi-insights`](packages/supi-insights/README.md) | See how you work with Pi: `/supi-insights` analyzes your past sessions in all projects and writes an HTML report with what works, where you lose time, and what to try next | You | None; each run sends one model request for each new session (at most 50 by default) and 8 for the report |

### Additional packages

Not part of the Recommended release stack:

| Package | What it is for | For | Every request |
|---|---|---|---|
| [`supi-prompt-improver`](packages/supi-prompt-improver/README.md) | `/supi-improve` rewrites your prompt draft with a model you choose; you approve the result | You | None; one or two model requests for each `/supi-improve` |

### Internal libraries

These packages power the stack and are not standalone Pi extensions:

- [`supi-lsp`](packages/supi-lsp/README.md) — starts the language servers and supplies Code Intelligence with hover, definitions, references, diagnostics, and rename and code-action plans; bundled by Code Intelligence, not installed directly.
- [`supi-tree-sitter`](packages/supi-tree-sitter/README.md) — Tree-sitter outlines, imports, exports, and call sites for 16 grammars in an isolated Node process; bundled by Code Intelligence, not installed directly.
- [`supi-code-runtime`](packages/supi-code-runtime/README.md) — shared contracts and workspace capability registry for Code Intelligence, bundled by `supi-lsp`, `supi-tree-sitter`, and `supi-code-intelligence`.
- [`supi-agent-runtime`](packages/supi-agent-runtime/README.md) — Agent Run lifecycle, the shared `/agents` viewer, background Run Batches with `agent_result` and `agent_cancel`, and Git worktree helpers; bundled by `supi-agent` and `supi-review`.
- [`supi-core`](packages/supi-core/README.md) — shared config, `/supi-settings` pages, model requests, Debug events, and session and terminal helpers; bundled by every SuPi extension.

## Context cost

The **Every request** column counts what a package adds to each request the agent sends: tool declarations and prompt rules. Packages marked *None* only change the terminal UI or run on your command.

- **The Recommended release stack** adds about 5,450 tokens to every request. For Claude models this is about 8,700 tokens, less than 5% of a 200,000-token context window.
- **Prompt caching lowers the price, not the size.** Tool declarations and prompt rules are at the stable start of each request. Providers with prompt caching bill them at the full input price for the first request of a session and after a cache miss, and at the lower cache-read price for the other requests. They use the same part of the context window in every request.
- **Tool results** add to the context only when the agent calls a tool. Each package README states how much one call can add.
- **Model requests outside your conversation**, such as Reviewer sessions or prompt suggestions, do not fill your context window, but the provider bills them.
- **Estimates** count characters ÷ 4 and are rounded. Tokenizers of current models count more, for Claude about 1.6 times as many. Run `/supi-context` to see the measured cost of each tool and prompt section for your session and model.
- **Reduce the cost:** install only the packages you need, turn off setting-gated tools in `/supi-settings`, hide tools or skills for one session with `/supi-capabilities` from `supi-extras`, or keep skills out of the prompt with `supi-skills`.

## Configure

The release stack includes [`supi-settings`](packages/supi-settings/README.md). Open the shared settings UI with:

```text
/supi-settings
```

Press Tab to switch between project and global scope. Settings show whether each value comes from the project, global configuration, or its default.

### Control skills

[`supi-skills`](packages/supi-skills/README.md) adds a searchable **Skills** section to `/supi-settings`. Each installed skill can be:

- **Enabled** — Pi can select the skill automatically, and you can start it explicitly.
- **Model invocation disabled** — only you can start the skill explicitly.
- **Disabled** — Pi does not load the skill or its command.

At the prompt, type `$` and part of a skill name. Select a result to insert `$skill-name`; SuPi runs it as `/skill:skill-name` when you submit. For example, if `code-review` is installed:

```text
$code-review Review the current changes.
```

Project choices inherit your global choices. Run `/reload` after you change whether a skill loads, or after you add or remove skills. Install `supi-extras` to hide model-visible skills for one session. This does not change explicit skill commands or `$skill-name` shortcuts.

The Recommended preset includes both `supi-skills` and `supi-settings`. For a standalone installation with skill controls, install both packages:

```bash
pi install npm:@mrclrchtr/supi-settings
pi install npm:@mrclrchtr/supi-skills
```

Install `@mrclrchtr/supi-extras` to manage session-only skill visibility with `/supi-capabilities`.

### Change the guidance for a tool

Each tool gives the model a description and rules for when to use it. For the tools that support it, you can change this text in a SuPi config file, for example to add a rule of your team. This changes only what the model reads about the tool, not how the tool behaves. It also changes the tool's [context cost](#context-cost).

Supported tools: `ask_user` (config section `ask-user`).

Use `~/.pi/agent/supi/config.json` for all projects or `.pi/supi/config.json` for one project. The section is the name from the list above, then `tools`, the tool name, and `promptSurface`:

```json
{
  "ask-user": {
    "tools": {
      "ask_user": {
        "promptSurface": {
          "appendPromptGuidelines": [
            "Use ask_user for release decisions that need maintainer approval."
          ]
        }
      }
    }
  }
}
```

- `description`, `promptSnippet`, and `promptGuidelines` replace the package default.
- `prependPromptGuidelines` and `appendPromptGuidelines` add rules before or after the current ones.
- `$reset` takes an array of `description`, `promptSnippet`, or `promptGuidelines` and restores those fields to the package default.

SuPi applies the package default, then the global file, then the project file. It uses the project file only when Pi trusts the project and the project has a trust-requiring resource, such as `.pi/settings.json`; otherwise it shows a warning. Run `/reload` after you edit a file.

## Update and remove

Update installed Pi packages:

```bash
pi update --extensions
```

To remove selected SuPi packages, open the installer and clear their scope checkboxes. Use `c` to clear the focused column, then review and confirm:

```sh
npx @mrclrchtr/supi-installer@latest
```

Unknown sources remain unchanged. Recognized Git/local or legacy root installs need manual removal through Pi. The old shell installer commands have been retired.

Remove one package:

```bash
pi uninstall npm:@mrclrchtr/supi-web
```

Run `/reload` or restart Pi after removing extensions.

## Give feedback

SuPi improves with your feedback. After a task, run `/supi-tooling-retro` to produce a compact retrospective of the SuPi surfaces you used — what helped, what fell short, what was missing, and what was noisy. This command ships with the `supi-debug` DevTool package; with Debug persistence enabled, it also stores each report for later gathering with `/skill:gather-retrospectives`:

```bash
pi install npm:@mrclrchtr/supi-debug
```

Share the result, or any friction you find in SuPi tools, prompts, skills, or injected context, as a [GitHub issue](https://github.com/mrclrchtr/supi/issues).

To work on SuPi itself, see [CONTRIBUTING.md](CONTRIBUTING.md).

If SuPi is useful to you, consider giving it a [star](https://github.com/mrclrchtr/supi/stargazers) as well.

## License

[MIT](LICENSE)

[code-intelligence]: https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-code-intelligence/assets/relationship-graph.png
