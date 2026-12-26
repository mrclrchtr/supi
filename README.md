![SuPi — extensions for the Pi coding agent](assets/social-preview.png)

# SuPi — Extension Stack for the Pi Coding Agent

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers)
[![License](https://img.shields.io/github/license/mrclrchtr/supi)](LICENSE)
[![Tweet](https://img.shields.io/twitter/url/http/shields.io.svg?style=social)](https://twitter.com/intent/tweet?text=SuPi%20is%20an%20open-source%20extension%20stack%20for%20the%20Pi%20coding%20agent%3A%20LSP%20%2B%20Tree-sitter%20code%20intelligence%2C%20semantic%20refactoring%2C%20code%20review%2C%20web%20docs%2C%20and%20more&url=https%3A%2F%2Fgithub.com%2Fmrclrchtr%2Fsupi&hashtags=pi,codingagent)

SuPi (short for **Super Pi**) is an open-source extension stack for the [Pi coding agent](https://github.com/earendil-works/pi): the agent navigates code by symbol, reads the web and current library documentation, and asks you instead of guessing, and you control what the model sees and what it costs.

![Agent finding references with code_graph and previewing a rename with code_refactor_plan](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-code-intelligence.gif)

## Install

You need [Pi](https://pi.dev) and Node.js 22.19 or later, with `pi` on `PATH`.

1. Open Pi in your project and use `/trust` to save project approval.
2. Run the [SuPi installer](packages/supi-installer/README.md) in a terminal:

   ```sh
   npx @mrclrchtr/supi-installer@latest
   ```

3. Press `r` to select the Recommended release stack, Enter to review the changes, and `y` to confirm. Then run `/reload` in Pi, or restart it.

Then [finish the setup](#finish-the-setup). You keep prompting Pi normally.

Each package has a **Project** and a **Global** checkbox, and `--project /path/to/project` selects another project directory. The [installer README](packages/supi-installer/README.md) describes all keys, scopes, removal, and failed changes.

> Pi extensions run with your user permissions. Review packages before installing them.

**If SuPi helps you, [give the repository a star on GitHub](https://github.com/mrclrchtr/supi/stargazers). Stars help other Pi users find the project.**

### One package

Every extension package is independently installable. The [package catalog](#package-catalog) states what each one is for and how many tokens it adds to every request:

```bash
pi install npm:@mrclrchtr/supi-code-intelligence
```

Add `-l` to install the package for the current project only.

### Finish the setup

The Recommended release stack loads without setup. These features stay off or do less until you set them up:

| Set up | You get | Without it |
|---|---|---|
| Language servers for your languages on `PATH`, such as `typescript-language-server`, `pyright-langserver`, `rust-analyzer`, or `gopls` ([all routes](packages/supi-code-intelligence/README.md#language-support)). SuPi does not download or install servers, and starts them only in trusted projects. | Definitions, references, implementations, diagnostics, and refactors in Code Intelligence | The features that need no server still work: the workspace overview, outlines, structural search, and syntax inspection |
| `CONTEXT7_API_KEY` in the shell that starts Pi ([free key](https://context7.com/dashboard), [setup](packages/supi-web/README.md#set-api-keys)) | Current library documentation from Context7 | The two docs tools fail; page fetch still works |
| Brave (default): `bx` on `PATH` with a Brave API key, or Exa: `EXA_API_KEY` ([setup](packages/supi-web/README.md#set-up-web-search)) | Web search | Missing `bx` for Brave or a missing key for Exa disables `web_search`. Without a Brave key, Brave searches fail |
| A suggestion model: add models with `/scoped-models`, then select one in `/supi-settings` → **Prompt suggestions** ([setup](packages/supi-prompt-suggestions/README.md#settings)) | Your next prompt as ghost text when an agent run ends | No suggestions |

To check the result:

- Run `/skill:supi-setup`. The agent audits your SuPi installation and configuration, including missing or failed language servers for the languages of the project, and changes nothing until you confirm.
- Run `/supi-ci-status` to see the state of each language server. The footer shows it too.
- Run `/supi-context` to see what each tool and prompt section costs in your session.

## What you get

The main uses of the Recommended release stack. The [package catalog](#package-catalog) lists every package.

### For the agent

- **Code by symbol, not by text.** Language servers supply definitions, references, diagnostics, and refactors, and bundled Tree-sitter parsers supply structure without a server; results say when an analysis is unavailable instead of silently guessing. → [`supi-code-intelligence`](packages/supi-code-intelligence/README.md)
- **Questions instead of guesses.** When a decision blocks the work, the agent asks you in one keyboard form, and you review your answers before it continues. → [`supi-ask-user`](packages/supi-ask-user/README.md)
- **The web and current library docs.** The agent reads public pages as Markdown, searches the web, and fetches library documentation from Context7, so you do not paste sources into the chat. → [`supi-web`](packages/supi-web/README.md)

![Agent asking one form with a single choice, a multi-select, a text answer, and a review step](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-ask-user.gif)

### For you

- **Control over what the model sees and what it costs.** One screen, `/supi-settings`, changes the settings of all SuPi packages and decides for each skill whether Pi can select it; `/supi-context` shows what fills your context window. → [`supi-settings`](packages/supi-settings/README.md), [`supi-skills`](packages/supi-skills/README.md), [`supi-context`](packages/supi-context/README.md)
- **Less friction in daily work.** Preview your next prompt as ghost text. With `/supi-capabilities`, hide tools and skills for one session or save a profile. You can also stash drafts and track Codex usage in the footer. → [`supi-prompt-suggestions`](packages/supi-prompt-suggestions/README.md), [`supi-extras`](packages/supi-extras/README.md)

![Searching and switching scope in /supi-settings](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-settings.gif)

Outside the Recommended release stack, [beta packages](#beta-additions) add compact Codemode rows, independent code reviews, delegated Agent Runs, second opinions from another model, and reports on your past sessions. Beta packages are the fastest-moving parts of the stack and may change between major releases.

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
| [`supi-extras`](packages/supi-extras/README.md) | Choose which extension tools and skills the model sees by session or profile, stash drafts, and track Git changes and context use in the footer | You | ~20 tokens while `bash` is active, plus occasional notices about overlapping changes on local `main` |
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
| [`supi-review`](packages/supi-review/README.md) | The agent starts independent, inspection-only code reviews of an exact Git target; an opt-in pilot measures reviewer models locally | You and the agent | ~2,600 tokens (~200 shared with `supi-agent`); opt-in ~450 for review feedback plus ~200 with one slot (more for additional slots), ~350 for reviewer replay; Reviewer sessions use their own context |
| [`supi-agent`](packages/supi-agent/README.md) | The agent delegates work to child agents with their own context, in the background or in parallel worktrees; `/supi-plan-critique` lets an independent agent check a plan | You and the agent | ~1,350 tokens (~200 shared with `supi-review`); Agent Runs use their own context |
| [`supi-processes`](packages/supi-processes/README.md) | The agent starts background Bash commands and collects results after a notice. You can follow live logs and stop one command with `/supi-processes` | You and the agent | ~550 tokens |
| [`supi-codemode`](packages/supi-codemode/README.md) | Compact Codemode rows show nested calls and failures. `tools.bash_batch` runs independent Bash commands in parallel and returns ordered statuses and previews | You and the agent | ~20 tokens while `codemode` is active |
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

### Global config file

SuPi reads global settings from `<agent-dir>/supi/config.json` and project settings from `.pi/supi/config.json`. `<agent-dir>` is Pi's agent directory: `~/.pi/agent` by default, or the directory from `PI_CODING_AGENT_DIR` or `pi --agent-dir` (`--agent-dir` takes precedence). SuPi resolves the directory on each config read and write. Project settings keep the same trust and precedence rules.

With a custom agent directory, SuPi does not read, copy, or merge the former default `~/.pi/agent/supi/config.json`. When that file exists and `<agent-dir>/supi/config.json` is missing, interactive Pi shows one optional manual migration notice per session with both paths. Review the former file, copy the settings you want into `<agent-dir>/supi/config.json`, and run `/reload` to reuse them; leave it alone to start fresh. SuPi leaves an existing `<agent-dir>/supi/config.json` unchanged and shows no notice. The default directory needs no migration.

### Control skills

[`supi-skills`](packages/supi-skills/README.md) adds a searchable **Skills** section to `/supi-settings`, where you choose for each installed skill, globally or per project, whether Pi can select it, only you can start it, or it is off. At the prompt, type `$` and part of a skill name to start a skill without its full `/skill:` command. The [`supi-skills` README](packages/supi-skills/README.md) has the details.

### Change the guidance for a tool

Each tool gives the model a description and rules for when to use it. For the tools that support it, you can change this text in a SuPi config file, for example to add a rule of your team. This changes only what the model reads about the tool, not how the tool behaves. It also changes the tool's [context cost](#context-cost).

Supported tools: `ask_user` (config section `ask-user`).

Use `<agent-dir>/supi/config.json` for all projects or `.pi/supi/config.json` for one project. The section is the name from the list above, then `tools`, the tool name, and `promptSurface`:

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

Removal keeps your SuPi configuration and other user data. See [Removal and failures](packages/supi-installer/README.md#removal-and-failures) for sources that the installer does not remove.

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
