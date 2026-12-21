<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-extras">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-extras/assets/social-preview.png" alt="SuPi Extras" width="100%">
  </a>
</div>

# @mrclrchtr/supi-extras — Session Controls and Terminal Polish for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-extras)](https://www.npmjs.com/package/@mrclrchtr/supi-extras)

Choose which extension tools and skills the [Pi coding agent](https://github.com/earendil-works/pi) sees for one session, or save your choices as a profile. Stash unfinished prompts and track Git changes, context use, and optional Codex usage in the footer.

| | |
|---|---|
| For | You: terminal commands, shortcuts, and a footer. The agent gets a 600-second default `bash` timeout and notices about changes that overlap with local `main`. |
| Context cost | ~20 tokens per request while `bash` is active, plus occasional overlap notices ([details](#context-cost)). |
| Needs | Pi's terminal UI for interactive controls. Optional: [`supi-skills`](../supi-skills/README.md) for skill controls, [`supi-settings`](../supi-settings/README.md) for the settings menu, Git for branch status, local [devkit](#main-overlap-notice) for overlap notices, Pi's Codex login for quota, [Herdr](#herdr) for pane status. |
| Status | Recommended release stack |

![Session Capabilities: disable debug, hide the code-review skill, then apply the research profile](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-extras-capabilities.gif)

## Install

```bash
pi install npm:@mrclrchtr/supi-extras
```

Then run `/reload` in Pi, or restart it. Add `-l` for a project-only install. Pi loads project packages only after you trust the project.

## Usage

### Commands and shortcuts

| Command or key | What it does |
|---|---|
| `/supi-capabilities` | Choose the extension tools and model-visible skills for this session |
| `/supi-stash` | Browse, restore, copy, delete, or clear saved prompt drafts |
| `/clone-session <session-id>` | Copy a saved session to the current worktree and switch to the copy. Search by name or ID with autocomplete. This does not copy files from the source worktree. |
| `/exit`, `/e` | Exit Pi |
| `/clear` | Start a new session (alias for `/new`) |
| `Alt+S` | Stash the current editor text |
| `Alt+C` | Copy the current editor text to the clipboard |

### Session capabilities

`/supi-capabilities` opens a searchable selector. Use it to hide extension tools and skills from the model for the current session, for example to keep `agent_run` out of a short research session. This removes the tool declaration or skill listing from future requests. It does not erase earlier messages or tool results.

- The selector lists active extension tools and tools you hid here. It can pick up tools that register later, but it cannot enable a tool that was inactive at startup. Pi's built-in tools and integration tools are not listed.
- Hidden skills affect only the model's skill catalog. Explicit `/skill:name` commands and `$name` shortcuts stay available. Skill controls need [`supi-skills`](../supi-skills/README.md); tool controls work without it.
- The session stores your choices. Resume restores them. Fork and `/clone-session` copy them. A default profile applies only to new sessions and empty sessions at startup that have no parent or saved choices.
- Tree navigation keeps explicit tool choices and does not change other tool choices.
- The selector waits until the agent is idle. It does not interrupt a running tool call.
- A saved exclusion stays when its tool or skill is absent, and applies again when the item becomes available.
- **Reset Tools**, **Reset Skills**, and **Reset All** remove your changes.
- The footer shows the number of changes and the applied profile name. `Modified` means that the session differs from the profile that you applied.

#### Profiles

Press Tab in `/supi-capabilities` to open **Profiles**. Apply a saved profile, save the current exclusions under a new name, replace or delete a profile, or choose a default. You select a global or project scope when you save. Replace and delete ask for confirmation.

A profile contains **exclusions**, not a fixed list. New tools and skills stay available unless the profile names them. A package row selects the current tools of that package only; it does not exclude future tools. Profiles do not change the model, instructions, child Agent Profiles, or security permissions.

Profiles are stored in `<agent-dir>/supi/config.json` ([global config file](../../README.md#global-config-file)) or in a trusted project's `.pi/supi/config.json`:

```json
{
  "sessionCapabilities": {
    "profiles": {
      "research": {
        "excludedTools": ["agent_run"],
        "hiddenSkills": ["implement"]
      }
    },
    "defaultProfile": "research"
  }
}
```

- Use `a` to `z` for profile IDs. Separate words with a single hyphen. An omitted list is empty. Unknown fields and invalid values cause errors.
- Project profiles and defaults need a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`. A project profile replaces the global profile with the same ID completely. An invalid project profile blocks that ID; Pi does not use the global one instead.
- A project without `defaultProfile` uses the global default. Set it to `null` to use no default in that project. A missing or invalid default causes a warning, and the session starts without exclusions.
- Applying a profile replaces the tool and skill choices of the session and stores a copy in the session. Later edits, deletion, and `/reload` do not change that copy. Resume and fork do not apply a new default.
- Saving a profile does not apply it.
- Deleting a profile leaves default references unchanged. Deleting a project profile can make a global profile with the same ID visible again; the confirmation tells you.
- **Reset All** clears the session exclusions and the profile name. It does not change saved profiles or defaults, and it does not apply the default again.
- You manage profiles only in the TUI. A configured default also applies in non-interactive modes.

### Prompt stash

![Stash picker overlay](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-extras-stash.png)

Press `Alt+S`, then enter a name or accept the suggested name. Pi saves the draft and clears the editor. Open `/supi-stash` to choose a draft:

- `Enter` — replace the current editor text with the draft and keep the saved copy
- `c` — copy the selected draft to the clipboard
- `d` — delete the selected draft
- `D` — delete all drafts across projects without confirmation
- `Esc` — close the list

All projects share `~/.pi/agent/supi/prompt-stash.json`. Drafts are plain text. Do not stash secrets.

### Compact Bash rows

For simple `devkit land` calls, the collapsed row shows the status and target directory, for example `⠹ devkit land · devkit-wt2 · 2s`. The spinner and elapsed time update once a second while the command runs. Narrow rows drop the time first and shorten long names in the middle to keep the worktree number visible. SuPi also recognizes a literal sibling path such as `cd ../devkit-wt2 && node bin/devkit.mjs land --compact`. Expand the row (`Ctrl+O` by default) for the original command and available output. Additional shell actions and unsupported options keep the usual Bash view. On replay, the collapsed row keeps the original Bash view if the command has no explicit target or the call failed.

Use `pnpm exec devkit land --jsonl --compact --expect 1` for live phases, lock waits, retries and failure reasons. For multiple commits, `--each "pnpm typecheck:ai"` keeps the compact view and shows the check. Other `--each` commands keep the normal Bash view. On a Bash timeout, the row shows the last reported step when available. Expand for phases grouped by attempt, the landed commit, warnings and diagnostic paths. Unknown events, incomplete results and malformed or truncated output also show the raw stream. Omit `--compact` to include live check logs in both the display and the model result. SuPi never fetches logs automatically. Only a complete landing result and successful Bash completion confirm a landing; truncated output may leave it unconfirmed.

### Compact codemode rows

![Compact codemode row with nested calls](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-extras-codemode.png)

One `codemode` script can chain many tool calls. While its row is collapsed, the package shows what the script did instead of its source. In the screenshot above, a 10-line health check ran 7 calls in less than two seconds.

- The first line of the script is the headline. A leading `//` comment shows as plain text, so start scripts with a comment that states their purpose.
- Each nested call has one line with its key argument (for example a path, command, or code-intelligence query), its status, and its duration from 100 ms. A failed call shows its error.
- Consecutive identical calls merge into one line with a count (`×5`) and their total duration.
- A status line shows the duration, the call count, failures, and the model cost. The first line of the output closes the row.
- At most 8 call lines show. Running and failed calls take priority, then the latest other calls. When calls are hidden, one line summarizes them, for example `… 5 more calls: bash ×4, read ×1`.

Expand tool output (`Ctrl+O` by default) to see Pi's full view with the script and its output. This also works for tools that wrap `codemode` and keep its `code` input.

### Open images in macOS Preview

In fullscreen mode on macOS, click any inline image in a tool result to open it in Preview. Your terminal must support the Kitty graphics protocol. Pi disables the iTerm2 image protocol in fullscreen mode. If a result contains several images, only the one you click opens.

- For a single `read` image, Preview opens the current file on disk.
- For other results, including `codemode`, Pi saves the selected image (PNG, JPEG, GIF, WebP, or BMP) in a private temporary directory. Pi removes these copies when you switch sessions, reload, or quit normally. A crash can leave copies in the system temporary directory. Save a separate copy if you want to keep edits.

![Clicking the SuPi banner in a read result opens it in macOS Preview](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-extras-image-preview.gif)

### Block Menu

![Block Menu with copy and esc on a code block](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-extras-block-menu.png)

In fullscreen mode (Pi's default `tuiMode`), a fenced code block shows `⋯` at the right end of its opening fence line while the pointer is over the block. Click `⋯`, then `copy`: the clipboard gets the block's content without the fences and with the original tabs, and the line briefly shows `✓ copied`. `esc`, the Escape key, or a click elsewhere closes the menu.

- Under tmux, zellij, and screen the terminal does not report pointer motion, so `⋯` stays visible on every block.
- Regular mode leaves the mouse to the terminal and shows no Block Menu.
- Only top-level blocks get the menu, not blocks in lists or quotes. A streaming block gets it after its closing fence arrives.

### Input frame

Enable **Input** → **Frame** in `/supi-settings` to add a rounded border and a colored π prompt to the main editor. The switch takes effect immediately. The frame works with or without [Prompt suggestions](../supi-prompt-suggestions/README.md). It does not replace another extension's custom editor.

![A two-line prompt in the input frame above the footer with Git status, context use, and sample Codex limits](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-extras-input-footer.png)

### Footer

The two lines below the editor replace Pi's default footer. The example above has **Landing status** and **Codex usage** enabled.

- **Path line:** the Git branch with ahead/behind and file counts, for example `main ⇡2 +1 !3 ?1`. Counts refresh after tool runs, at most once per second. The stash count includes only stashes made on the current branch, because all worktrees of a repository share one stash stack. Status from other SuPi packages, such as the LSP status, shows on the right.
- **Session line:** token totals, cache totals with the cache-hit rate, cost, and context usage. Cache-hit and context values change color at their thresholds; context usage also shows a small bar unless icons are `ascii`. The model and thinking level show on the right.
- **Issue links:** when the first user message on the current branch of the session names GitHub issues or pull requests, the path line shows them after the session name, for example `• #12 acme/app#5`. It recognizes `github.com` issue and pull request URLs, `owner/repo#12`, and a bare `#12`, which resolves against an `origin` remote on GitHub. Expanded skills and code are ignored. Terminals with hyperlink support link each reference to GitHub.
- **Landing status** (off by default): on a branch other than the Default Branch, the path line shows whether the branch is Landed, which means that all its commits are on the local Default Branch. Pi checks the branch named by `origin/HEAD` first, then `main`, then `master`. `✓main` means Landed. `→main ⇡3 ⇣17` means that 3 commits are not on `main` yet and `main` has 17 commits that the branch does not have. Only ancestry counts, so squash and cherry-pick integrations stay unlanded. Uncommitted changes do not count. The status is hidden on the Default Branch and on a detached HEAD.
- Statuses that other extensions set with Pi's `setStatus()` show on a third line.
- When the window is narrow, the right side of each line becomes shorter first.

#### Codex subscription usage

With Pi's `openai-codex` OAuth login, turn on **Footer** → **Codex usage** in `/supi-settings`. It is off by default. Without the settings menu, set `"footer": { "codexUsage": true }` in your [SuPi config](#settings).

The [example above](#input-frame) shows **62% used** for the five-hour limit and **38% used** for the weekly limit. The time (`22:34`) is the local reset time for the window closest to its limit, here the five-hour window. Usage changes to the warning color at 75% and the error color at 90%. A weekly-only plan shows just `7d`.

The footer checks usage when you enable the setting, start a session, select a model, or finish a turn. Turn updates wait at least one minute between requests. Selecting a Codex model resets that timer. Switching away from Codex or turning the setting off clears the display and cancels any pending request.

### Tab-title spinner

While the agent works, a spinner turns in the terminal tab title. When the turn ends, the title shows a done marker. The spinner pauses while `ask_user` waits for your answer.

### Herdr

![Herdr sidebar for the Login review session with two background Agent Runs, model, thinking level, and context use](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-extras-herdr.png)

Inside a [Herdr](https://herdr.dev) TUI pane (`HERDR_ENV=1`) in Pi's TUI, the package gives status signals to Herdr and names the tab after the session:

- The terminal title stays `π - <name> - <dir>`, without spinner, done or review icons, and without the terminal bell. Herdr shows the status instead.
- While a dialog waits for your answer, Herdr marks the pane `blocked`: `select`, `confirm`, `input`, and `editor` dialogs of any extension, and SuPi forms such as `ask_user` and the `/supi-improve` review. This needs Herdr's Pi integration (`herdr integration install pi`). Other custom screens, such as `/agents` and `/supi-settings`, do not count as waiting.
- While Agent Runs work, the pane's `idle` and `done` states read `idle · 2 agent runs` or `done · 1 agent run`, because background runs continue after Pi's turn ends. A run whose result is ready no longer counts, also when its optional retrospective still runs. Herdr's own state, `herdr agent wait`, and notifications do not change.
- The tab label shows the working directory, for example `π supi-wt2`, so you can tell worktrees in one Herdr workspace apart. A named session (`/name fix-login`) changes it to `π fix-login` and sets the sidebar agent to `pi: fix-login`. Labels have at most 30 characters.
- The package changes only a tab label that is all digits (Herdr's default) or starts with `π `. A label that you set stays. When you quit Pi, a `π ` label goes back to the tab's position; `/reload`, `/new`, `/resume`, and forks keep it.
- With the `herdr.auto-title` plugin installed, the package leaves tab names to the plugin and sets only the sidebar agent.
- The pane reports four sidebar tokens: `$model` (model ID, for example `claude-opus-5-5`), `$thinking` (thinking level, for example `high`; absent when thinking is off), `$ctx` (context usage, for example `42%`), and `$cost` (session cost in dollars, for example `1.83`; absent at zero). `$cost` is a bare number, so Herdr's numeric `gt`/`lt` rules can color it. `$ctx` keeps its `%`, so it needs text rules. The tokens update after each turn, after model or thinking changes, and after compaction, and are removed when you quit Pi. Herdr shows them only in rows that you configure, for example in `~/.config/herdr/config.toml`. This example colors context yellow from 60% and red from 80%. The first matching rule wins, and the `equals` rules without styles keep `6%` to `9%` out of the `starts_with` rules:

  ```toml
  [ui.sidebar.agents.rows_by_agent]
  pi = [
    ["state_icon", "workspace", "tab"],
    [
      { token = "$model", dim = true },
      { token = "$thinking", dim = true },
      { token = "$ctx", rules = [
        { equals = "6%" }, { equals = "7%" }, { equals = "8%" }, { equals = "9%" },
        { equals = "100%", fg = "#ed8796", bold = true },
        { starts_with = "8", fg = "#ed8796", bold = true }, { starts_with = "9", fg = "#ed8796", bold = true },
        { starts_with = "6", fg = "#eed49f" }, { starts_with = "7", fg = "#eed49f" },
      ] },
    ],
  ]
  ```

In the Herdr desktop app (a herdr-core terminal: `HC_TERMINAL_ID` set, `TERM_PROGRAM=ghostty`, not inside tmux), the title also stays plain and the bell stays off. The app gets Pi's status from Pi itself and names an unnamed tab after the title, so the package names nothing there. `HERDR_*` variables that reach an app terminal, for example when you started the app from a Herdr TUI shell, are ignored.

### Default `bash` timeout

Pi's `bash` tool has no default timeout. When the model calls `bash` without `timeout`, the package sets 600 seconds, so a hung command cannot stop an unattended session. Explicit `timeout` values stay unchanged; other tools are not affected. Because Pi tells the model that `timeout` has no default, the package adds one rule to the `bash` rules in the system prompt: `` `bash` calls without `timeout` stop after 600 seconds; set `timeout` for longer runs. ``

Agent Runs of SuPi Agent and SuPi Review apply the same default, also without this package.

### Main overlap notice

Before each agent run, the package looks for `node_modules/.bin/devkit` at the Git repository root. If the file is executable, the package runs `devkit worktree behind --json` with a 3-second timeout. Notices require [devkit](https://github.com/mrclrchtr/devkit) 1.6.0 or newer. If the check fails, the session continues without a notice.

When local `main` has new commits that change files the branch also changes (in its commits or in the working tree), the agent gets a visible message that names the commits and files and asks to rebase onto `main` now. This lets the agent resolve conflicts before it verifies the work. The check does not run `git rebase` itself. Example message to the agent:

```text
Local `main` has new commits that change files this branch also changes (2 commits behind `main`):
- 3f9c2a1b7e feat(web): add the fetch timeout: packages/supi-web/src/fetch.ts
Rebase onto `main` now (`git rebase main`) before you continue, …
```

The agent sees up to 10 file names per commit and a count of the rest. A commit appears again if another file overlaps. Starting or resuming a session, compaction, and `/tree` navigation reset the list of reported overlaps. There is no notice on `main`, without a local `main`, or when no files overlap.

### Headless Git

The package overrides `GIT_EDITOR` and `GIT_SEQUENCE_EDITOR` with `true` for Pi and its subprocesses. Git skips the editor even for commands you run with `!` or `!!`. Run Git in a separate terminal if you need an interactive editor.

## Settings

Open `/supi-settings` with [`supi-settings`](../supi-settings/README.md) installed, or edit `<agent-dir>/supi/config.json` (global) or `.pi/supi/config.json` (project) and run `/reload`. Project values for **Codex usage** require a [trusted project](#profiles) because the setting enables network requests. The other settings in this table, including **Default Timeout**, apply even in untrusted projects.

| Page → setting | Config key | Default | What it does |
|---|---|---|---|
| **Input** → Frame | `input.frame` | `false` | Show a rounded frame and π prompt in the main editor |
| **Footer** → Codex usage | `footer.codexUsage` | `false` | Query ChatGPT for subscription usage and reset time |
| **Footer** → Icons | `footer.icons` | `auto` | Icon set: `auto`, `nerd`, `unicode`, or `ascii` |
| **Footer** → Git status | `footer.gitStatus` | `true` | Show ahead/behind, file counts, and branch stashes |
| **Footer** → Landing status | `footer.landingStatus` | `false` | Show whether the branch is Landed on the local Default Branch |
| **Footer** → Issue link | `footer.issueLink` | `true` | Show and link GitHub issues named in the first user message |
| **Codemode View** → Compact rows | `codemode-view.compact` | `true` | Show collapsed `codemode` rows as a call summary |
| **Block Menu** → Enabled | `block-menu.enabled` | `true` | Show the Block Menu on code blocks in fullscreen mode |
| **Bash Timeout** → Default Timeout | `bash-timeout.defaultTimeout` | `600` | Seconds for `bash` calls without `timeout` |

- `auto` cannot detect the terminal font. It uses Nerd Font icons on a local UTF-8 terminal, Unicode symbols over SSH, and ASCII otherwise. `ascii` uses the plain `path (branch)` layout.
- A Compact rows change applies to new rows and to rows that Pi builds again on `/reload`. A Block Menu change applies immediately.
- Set **Default Timeout** to a positive number of seconds. Zero does not disable the timeout: invalid values fall back to 600 seconds. The `bash` rule in the system prompt names the value that you set.
- Session capability profiles use the `sessionCapabilities` section; see [Profiles](#profiles).

## Context cost

SuPi Extras adds no tools and makes no model calls. The footer and compact rows change only what you see, not the results the model receives. See the [root README](../../README.md#context-cost) for the estimation method.

| When | Cost |
|---|---|
| Every request | ~20 tokens for the default-timeout rule of `bash`, only while `bash` is active |
| When used | ~60 tokens per [Main overlap notice](#main-overlap-notice), plus a short ID, subject, and up to 10 file names for each overlapping commit |

To reduce the cost of other packages, hide their tools or skills for one session with `/supi-capabilities`, or save the choice as a profile.

## Requirements, limits, and privacy

- The capability selector, shortcuts, footer, Block Menu, and compact rows need Pi's interactive terminal UI. The `bash` timeout and Git editor variables also apply in RPC, JSON, and print mode.
- [Prompt drafts](#prompt-stash) are shared across projects. Each Pi process writes its own list on exit, so concurrent sessions can overwrite each other's changes.
- Session capability choices are stored in the session file. Profiles are stored in the SuPi config files.
- The footer runs local `git` commands in the working directory. Issue links read the `origin` remote; the package sends no network requests for them.
- **Codex usage** sends your Pi OAuth access token and ChatGPT account ID to `https://chatgpt.com/backend-api/wham/usage`, not your prompts or files. It runs only in the TUI with the standard Codex backend and the setting enabled. No separate login is needed.
- The [overlap check](#main-overlap-notice) runs the repository's `node_modules/.bin/devkit` if executable, even in untrusted projects. Commit subjects and file names in the notice enter the conversation and go to the model provider.
- In a Herdr TUI pane, the package runs the `herdr` CLI (`HERDR_BIN_PATH`, else `herdr` on `PATH`).

## Troubleshooting

- **No Codex usage:** check that **Footer** → **Codex usage** is on, the project is trusted if you set it there, and you are using Pi's `openai-codex` login. The footer hides unavailable or expired limits and failed requests. Select a Codex model to retry immediately, or finish another turn after a minute.
- **Footer icons show as boxes:** set **Footer** → **Icons** to `unicode` or `ascii`.
- **Warning that the Block Menu is off:** a Pi update changed the parts that the Block Menu uses, so it turned itself off. SuPi shows this warning once per Pi process while the setting is on. Turn off **Block Menu** → **Enabled** to stop the warning, and update SuPi.
- **Drafts are lost after a restart:** the package could not read or write `~/.pi/agent/supi/prompt-stash.json`, so it kept drafts in memory only. Check the permissions of that file.
- **Warning about Herdr:** a `herdr` call failed. Pi keeps running and shows one warning per session; [`supi-debug`](../supi-debug/README.md) events show the details.
- **A tool is missing from `/supi-capabilities`:** check whether its extension enabled it at startup. The selector cannot turn on a tool that was disabled then. Pi built-ins and integration tools are not listed.
- **Commands stop too early:** raise **Bash Timeout** → **Default Timeout**. With [`supi-debug`](../supi-debug/README.md), each timeout records a `bash-timeout` event with the timeout, the elapsed time, and the time since the last output. A `bash-timeout-retry` event shows that the model started the same command again, a sign that the timeout was too short.
- **Warning about `@mrclrchtr/supi-bash-timeout`:** that package is now part of SuPi Extras, and its settings keep working. Run the `pi remove` command in the warning.
