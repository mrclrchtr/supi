![SuPi — extensions for the Pi coding agent](assets/social-preview.png)

# SuPi — Extension Stack for the Pi Coding Agent

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers)
[![License](https://img.shields.io/github/license/mrclrchtr/supi)](LICENSE)
[![Tweet](https://img.shields.io/twitter/url/http/shields.io.svg?style=social)](https://twitter.com/intent/tweet?text=SuPi%20is%20an%20open-source%20extension%20stack%20for%20the%20Pi%20coding%20agent%3A%20LSP%20%2B%20Tree-sitter%20code%20intelligence%2C%20semantic%20refactoring%2C%20code%20review%2C%20web%20docs%2C%20and%20more&url=https%3A%2F%2Fgithub.com%2Fmrclrchtr%2Fsupi&hashtags=pi,codingagent)

SuPi (short for **Super Pi**) is an open-source extension stack for the [Pi coding agent](https://github.com/earendil-works/pi). The agent gets tools that Pi does not have by default: it navigates code by symbol with language servers and Tree-sitter, reads web pages and current library documentation, and asks you in a form instead of guessing. You get one settings screen, control over which skills and tools the model sees, and a report of what fills your context window.

You keep prompting Pi normally. Every package installs alone, and the [package catalog](#package-catalog) states what each one is for and how many tokens it adds to every request.

![Agent finding references with code_graph and previewing a rename with code_refactor_plan](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-code-intelligence.gif)

**If SuPi helps you, [give the repository a star on GitHub](https://github.com/mrclrchtr/supi/stargazers). Stars help other Pi users find the project.**

## Install

1. Install [Pi](https://pi.dev) and Node.js 22.19 or later. Make sure `pi` is on `PATH`.
2. Open Pi in your project and use `/trust` to save project approval.
3. Run the [SuPi installer](packages/supi-installer/README.md) in a terminal:

   ```sh
   npx @mrclrchtr/supi-installer@latest
   ```

4. Press `r` to select the Recommended release stack, Enter to review the changes, and `y` to confirm.
5. Run `/reload` in Pi, or restart it.

Then [set up what the stack needs](#after-you-install).

> Pi extensions run with your user permissions. Review packages before installing them.

### Installer options

Each package row has a **Project** and a **Global** checkbox. They represent direct declarations in those scopes, not whether a capability is active. Clearing Project does not disable a global declaration.

- `r`: replace the focused column with the Recommended release stack.
- `a`: select All current packages in that column, including beta packages, DevTools, Consulting, and Prompt Improver.
- `c`: clear editable declarations in that column.

To target another project directory:

```sh
npx @mrclrchtr/supi-installer@latest --project /path/to/project
```

The installer requires saved project trust even for global-only work. It never grants trust or installs Pi. The [installer README](packages/supi-installer/README.md#removal-and-failures) describes removal and failed changes.

### One package

Every extension package is independently installable:

```bash
pi install npm:@mrclrchtr/supi-code-intelligence
```

Add `-l` to install the package for the current project only.

### After you install

The Recommended release stack works without setup, but some features need something from you. Without it, they stay off or do less:

| Set up | You get | Without it |
|---|---|---|
| Language servers for your languages on `PATH`, such as `typescript-language-server`, `pyright-langserver`, `rust-analyzer`, or `gopls` ([all routes](packages/supi-code-intelligence/README.md#language-support)). SuPi does not download or install servers. | Definitions, references, implementations, diagnostics, and refactors in Code Intelligence | Only the Tree-sitter features work: outlines, structural search, and syntax inspection |
| `CONTEXT7_API_KEY` in the shell that starts Pi ([free key](https://context7.com/dashboard), [setup](packages/supi-web/README.md#set-api-keys)) | Current library documentation from Context7 | The two docs tools fail; page fetch still works |
| The `bx` CLI on `PATH` ([setup](packages/supi-web/README.md#set-up-web-search)) | Web search | The agent has no `web_search` tool |
| A suggestion model in `/supi-settings` → **Prompt suggestions** ([setup](packages/supi-prompt-suggestions/README.md#settings)) | Your next prompt as ghost text after each agent run | No suggestions |

To check the result:

- Run `/skill:supi-setup`. The agent audits your SuPi installation and configuration, including missing or failed language servers for the languages of the project, and changes nothing until you confirm.
- Run `/supi-ci-status` to see the state of each language server. The footer shows it too.
- Run `/supi-context` to see what each tool and prompt section costs in your session.

## What you get

This section shows the main uses. The [package catalog](#package-catalog) lists every package.

### The agent navigates code by symbol, not by text

Most coding agents can read files and search text. [`supi-code-intelligence`](packages/supi-code-intelligence/README.md) gives the agent two complementary sources of code facts:

- **Language servers (LSP)** provide types, definitions, references, implementations, diagnostics, workspace symbols, and semantic refactoring.
- **Tree-sitter ASTs** provide syntax, outlines, structural search, and outgoing calls. The parsers are bundled and need no server.

The agent can find every reference of a symbol before it changes a signature, rename a symbol in all files with a previewed refactor instead of text edits, and check diagnostics after an edit. Results state their evidence and say when semantic or structural analysis is unavailable instead of silently guessing.

[See all Code Intelligence screenshots →](packages/supi-code-intelligence/README.md#see-it-in-action)

### The agent asks you instead of guessing

When a decision blocks the work, the agent asks one focused form with [`supi-ask-user`](packages/supi-ask-user/README.md). You choose options, type answers, add comments, and review everything before the agent continues.

![Agent asking one form with a single choice, a multi-select, a text answer, and a review step](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-ask-user.gif)

### The agent reads the web and current library docs

With [`supi-web`](packages/supi-web/README.md), the agent reads public pages as Markdown, searches the web, and fetches current library documentation from Context7, so you do not paste sources into the chat. Long pages go to temporary files instead of flooding the context window.

### You control what the model sees and what it costs

- **One settings screen.** [`supi-settings`](packages/supi-settings/README.md) changes the settings of all SuPi packages in `/supi-settings`, for one project or for all projects.
- **Skills on your terms.** With [`supi-skills`](packages/supi-skills/README.md) you choose for each skill whether Pi can select it, only you can start it, or it is off. Type `$` to search and start a skill.
- **Tools per session.** `/supi-capabilities` from [`supi-extras`](packages/supi-extras/README.md) hides tools and skills from the model for one session.
- **Context report.** `/supi-context` from [`supi-context`](packages/supi-context/README.md) attributes the tokens in your context window to tools, prompt sections, and files.

![Searching and switching scope in /supi-settings](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-settings.gif)

### Less friction in daily work

- [`supi-prompt-suggestions`](packages/supi-prompt-suggestions/README.md) suggests your next prompt as ghost text, so you can accept it with one key.
- [`supi-extras`](packages/supi-extras/README.md) shows `codemode` scripts as short call lists, stashes prompt drafts, copies code blocks, shows Git and session state in the footer, and stops hung `bash` commands with a default timeout.
- [`supi-pi-patches`](packages/supi-pi-patches/README.md) makes the agent waste fewer calls and tokens with Pi's built-in `bash` and `codemode` tools.

### Beta: reviews, delegated work, and second opinions

These packages are not part of the Recommended release stack. Select them in the installer or install them alone:

- [`supi-review`](packages/supi-review/README.md): the agent starts independent, inspection-only reviews of an exact Git target, and you start one with `/supi-review`.
- [`supi-agent`](packages/supi-agent/README.md): the agent delegates work to child agents with their own context, in the background or in parallel worktrees. `/supi-plan-critique` lets an independent agent check a plan.
- [`supi-consulting`](packages/supi-consulting/README.md): the agent asks Google Antigravity, an independent agent on another model, for a second opinion or web research.
- [`supi-insights`](packages/supi-insights/README.md): `/supi-insights` analyzes your past sessions and writes an HTML report with what works, where you lose time, and what to try next.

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

Beta packages are the fastest-moving parts of the stack and may change between major releases. Select them individually or use All in the installer. Consulting is opt-in and is not part of Recommended:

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

Project choices inherit your global choices. At the prompt, type `$` and part of a skill name to start a skill without its full `/skill:` command:

```text
$code-review Review the current changes.
```

To hide skills from the model for one session only, use `/supi-capabilities` from `supi-extras`. The [`supi-skills` README](packages/supi-skills/README.md) has the details.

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

Removal keeps your SuPi configuration and other user data. Unknown sources remain unchanged. Recognized Git/local or legacy root installs need manual removal through Pi; see [Removal and failures](packages/supi-installer/README.md#removal-and-failures).

Remove one package:

```bash
pi remove npm:@mrclrchtr/supi-web
```

Run `/reload` or restart Pi after removing extensions.

## Give feedback

SuPi improves with your feedback. After a task, run `/supi-tooling-retro` to produce a compact retrospective of the SuPi surfaces you used — what helped, what fell short, what was missing, and what was noisy. This command ships with the `supi-debug` DevTool package; with Debug persistence enabled, it also stores each report for later gathering with `/skill:gather-retrospectives`:

```bash
pi install npm:@mrclrchtr/supi-debug
```

Share the result, or any friction you find in SuPi tools, prompts, skills, or injected context, as a [GitHub issue](https://github.com/mrclrchtr/supi/issues).

To work on SuPi itself, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
