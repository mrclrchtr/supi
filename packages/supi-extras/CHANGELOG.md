# Changelog

## [23.1.0]

- The SuPi footer and Herdr cost now include delegated model calls, tool usage and summaries, matching Pi's session totals.

## [23.0.0]

- **Breaking:** For recorded paths starting with `@`, Preview opens the stored image instead of guessing which file was read. Use `pics/photo.png` for a file under `pics` or `./@pics/photo.png` to open the current file under `@pics`.

- `devkit land --jsonl` keeps showing live progress when you specify numeric `--timeout` or `--retries` values.

## [22.0.0]

- **Breaking:** Compact Codemode rows moved to `supi-codemode`. **Migration:** Run `pi install npm:@mrclrchtr/supi-codemode` and `/reload` to keep them. The `codemode-view.compact` setting is unchanged.
- `devkit land --jsonl` shows live phases, lock waits, retries and failure reasons in Bash rows, including the last reported step on a Bash timeout. The compact view also supports `--each "pnpm typecheck:ai"`. Expand for the elapsed time, phases grouped by attempt, the landed commit, warnings, diagnostic paths and available check output. Raw JSONL appears only when the stream is incomplete or cannot be fully interpreted. Add `--compact` to omit check logs from both Pi and the model.

## [21.1.0]

- Collapsed Bash rows now show the target worktree and running, success, or failure status for simple `devkit land` calls. While running, the row shows elapsed time when space permits. Narrow rows prioritize the worktree number. Expand the row to see the original command and output. On replay, failed calls and commands without an explicit target keep the original Bash view.

## [21.0.0]

- **Breaking:** Global **Input**, **Footer**, **Codemode View**, **Block Menu**, and **Bash Timeout** settings and session capability profiles now follow Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.
- In fullscreen Pi on macOS with the Kitty graphics protocol, click an inline image from any tool, including `codemode`, to open it in Preview. You can select individual images even when a result contains several. Single `read` images still open the original file. Other images use temporary copies that Pi removes on normal session shutdown.

## [20.3.0]

- Enable **Input → Frame** in `/supi-settings` for a rounded border and a colored π prompt. The frame switches live, respects project overrides and works with or without prompt suggestions.

## [20.2.0]

- Enable **Footer** → **Codex usage** in `/supi-settings` (off by default) to show Codex subscription usage and the reset time of the fullest window using your existing Pi login.

## [20.1.0]

- In a repository that installs devkit 1.6.0 or newer, the agent learns before each prompt when local `main` has new commits that change files its branch also changes. A message names the commits and files and asks to rebase onto `main` now, instead of `devkit land` stopping on conflicts after the work is verified ([#794](https://github.com/mrclrchtr/supi/issues/794)).

## [20.0.0]

- **Breaking:** project capability profiles and the project default profile apply only in a trusted project, because a profile can turn tools such as `bash` back on. A project counts as trusted when Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; Pi trusts a project with only `.pi/supi/` without asking. Display settings (footer, block menu, codemode view) and the `bash` timeout still apply from any project. To keep project values in your own repository, run `/trust` in it once, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753)).

## [18.0.0]

- RPC clients receive the `/supi-capabilities` status (`supi-capabilities`, for example `◈2 review`) as a plain `setStatus` record, sent only when its text changes. Before, only the TUI showed it ([#734](https://github.com/mrclrchtr/supi/issues/734)).
- The `bash` timeout rule in the system prompt is shorter: ``bash` calls without `timeout` stop after 600 seconds; set `timeout` for longer runs.`

## [17.0.0]

- The footer can show the Landing Status of a branch other than `main`: `✓main` when every commit is on local `main`, as after a fast-forward landing, or `→main ⇡3 ⇣17` with the commits not yet on `main` and those it lacks. Useful when you develop in worktrees and land with fast-forwards. Turn it on under `/supi-settings` → **Footer** → **Landing status**.
- The rules of `bash` in the system prompt name the default timeout, for example ``bash` calls without `timeout` stop after 600 seconds, despite the parameter description; set `timeout` for longer runs.`, so the model sets `timeout` for longer runs instead of relying on Pi's "no default timeout".
- With SuPi Debug enabled, a `bash` timeout records a `bash-timeout` Debug event (timeout, default or explicit, elapsed time, time since the last output, session or Agent Run), and starting the same command again records `bash-timeout-retry` with the new timeout. Use them to check whether the default timeout fires too early.
- `Alt+C` and the `/supi-stash` copy action now copy through Pi's clipboard, like `/copy`: over SSH they reach your local clipboard through OSC 52, and a failed copy names the cause, for example a missing `xclip` ([#706](https://github.com/mrclrchtr/supi/issues/706)).

## [16.1.0]

- In fullscreen mode, a closed code block in the chat shows a `⋯` Block Menu on its opening fence line. Click it, then `copy`, to put the block's content on the clipboard without fences and with its original tabs. Under tmux, zellij, and screen, `⋯` stays visible because those terminals report no pointer movement. Turn it off under `/supi-settings` → **Block Menu**.
- Inside a Herdr TUI pane, the tab is named after the working directory (`π supi-wt2`) and, once the session has a name, after the session (`π fix-login`); the sidebar agent then shows `pi: fix-login`. Tab labels you set yourself are never changed; quitting Pi gives the tab its position number back. Every waiting dialog marks the pane `blocked`, and the tab title keeps no spinner, status icons, or bell, so Herdr's own status is not duplicated ([#699](https://github.com/mrclrchtr/supi/issues/699)).
- Inside a Herdr TUI pane, Pi reports the sidebar tokens `$model` (model id), `$thinking` (thinking level), `$ctx` (context usage, for example `42%`), and `$cost` (session cost in dollars, as a bare number for Herdr's `gt`/`lt` rules). Herdr's sidebar rules can color them, for example context red from 80 %. Add them to a `[ui.sidebar.agents]` row in Herdr's `config.toml` to see them; the README has an example.
- Inside a Herdr TUI pane, screens you open yourself, such as `/agents` and `/supi-settings`, and the progress loader of `/supi-review` no longer mark the pane `blocked`. Only dialogs and forms that wait for your answer do, such as `ask_user` and the `/supi-improve` review.
- Inside a Herdr TUI pane, Agent Runs that are still working after Pi's turn ends show in the pane's state, for example `idle · 2 agent runs` or `done · 1 agent run`, so the pane no longer looks finished while background runs continue. The label clears when the last run ends; a run whose result is ready no longer counts, even while its optional retrospective still runs.
- In the Herdr desktop app, the tab title also keeps no spinner, status icons, or bell, so `📋` and `🔍` no longer show in the app's agents list. Unnamed app tabs already show the Pi title. A Pi started in the app from a Herdr TUI shell no longer renames that Herdr TUI tab ([#701](https://github.com/mrclrchtr/supi/issues/701)).
- Only the TUI rings the terminal bell when a run finishes. `pi -p` in a terminal no longer rings it, and RPC and JSON clients no longer get a BEL byte on stderr ([#700](https://github.com/mrclrchtr/supi/issues/700)).

## [15.0.0]

- In RPC, the tab title spinner no longer sends a `setTitle` record about every 80 ms. While the agent works, the title shows a static `⠋` and is sent again only when its text changes, for example after `/name`. The TUI animation is unchanged ([#663](https://github.com/mrclrchtr/supi/issues/663)).
- When a session ends, the restored tab title keeps the session name, for example `π - my-feature - repo` instead of `π - repo`.

## [14.3.0]

- The footer path line shows the GitHub issues and pull requests named in the first user message after the session name, for example `• #12 acme/app#5`, linked to GitHub in terminals that support hyperlinks. A bare `#12` resolves against a GitHub `origin` remote. Turn it off under `/supi-settings` → **Footer** → **Issue link**.

## [14.0.0]

- The footer is organized in sections with one separator. The path line now holds workspace state: path and Git on the left, the LSP status on the right. The session line holds metrics on the left and the model on the right, with status icons such as Consulting `✦` and Session Capabilities `◈` before the model name. Sections are separated by a dim ` · ` everywhere, including between model and thinking level (formerly `•`). A subscription shows as `$3.113 sub` instead of `$3.113 (sub)`. When the window is narrow, the right side of each line shortens first. Nerd Font icons now come from one Material Design outline set: folder (U+F0256), branch (U+F062C), session name (U+F00C3), and stash (U+F120E), with one space after the folder icon instead of two.
- Extension statuses set through Pi's `setStatus()` still appear on the status line; a status with the same key as a SuPi footer contribution is shown only once.

## [13.0.0]

- **Breaking:** Absorbs the former `@mrclrchtr/supi-bash-timeout` package: `bash` calls without `timeout` get the configured default, now 600 seconds instead of 120 so test and check runs are no longer cut off, configurable under `/supi-settings` → **Bash Timeout**. Migration: run `pi remove npm:@mrclrchtr/supi-bash-timeout`; the `bash-timeout` config section is unchanged. While `@mrclrchtr/supi-bash-timeout` is still declared in user or trusted project settings, SuPi Extras shows one warning per Pi process with the exact `pi remove` command, adding `--local` for project declarations ([#596](https://github.com/mrclrchtr/supi/issues/596)).
- The footer path line shows Git ahead/behind, file counts, and branch stashes next to the branch, plus Nerd Font, Unicode, or ASCII icons. The stats line groups its values, colors cache-hit and context thresholds, and shows a context bar. Configure both under `/supi-settings` → **Footer**.
- Collapsed rows of Pi's `codemode` tool are compact: script first line (a leading comment shows as plain text), nested calls with their key argument (repeats merged as `×N`; at most 8 rows with failures kept and a `… N more calls: bash ×4, read ×4` row for the rest), a status summary, and the first output line. Expanded rows keep Pi's full view. Turn them off under `/supi-settings` → **Codemode View**.

## [11.3.0]

- Added package-specific release notes for session controls, prompt stashing, shortcuts, and activity indicators.
