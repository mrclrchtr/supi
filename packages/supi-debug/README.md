<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-debug">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-debug/assets/social-preview.png" alt="SuPi Debug" width="100%">
  </a>
</div>

# @mrclrchtr/supi-debug — Debug Events, Cache Forensics, and Tooling Feedback for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-debug)](https://www.npmjs.com/package/@mrclrchtr/supi-debug)

Find out why SuPi or a [Pi coding agent](https://github.com/earendil-works/pi) session misbehaved. You and the agent read the debug events that SuPi packages record, you trace prompt-cache drops across past sessions, and you turn the task you just finished into concrete feedback about the tools.

| | |
|---|---|
| For | The agent: the `debug` tool, and the opt-in `tui_render` and `cache_forensics` tools. You: `/supi-debug`, `/supi-cache-history`, `/supi-cache-forensics`, `/supi-tooling-retro`, two skills, and the **Debug** and **Cache Forensics** pages in `/supi-settings`. |
| Context cost | ~300 tokens in every request; the opt-in tools add ~450 and ~350 ([details](#context-cost)) |
| Needs | Optional: Git and an authenticated GitHub CLI (`gh`) for retrospective comparisons. Event capture is off until you turn on **Debug → Enabled**. `tui_render` needs the interactive terminal UI. |
| Status | DevTool, not part of the Recommended release stack |

![Debug event report](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-debug.png)

## Install

```bash
pi install npm:@mrclrchtr/supi-debug
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## Usage

### Read debug events

SuPi packages record debug events, for example LSP request timings, fallback reasons, or a `bash` timeout. Capture is off by default. Turn on **Debug → Enabled** in `/supi-settings`, then reproduce the problem.

Show the events yourself with `/supi-debug`. Add exact filters as `key=value`:

```text
/supi-debug source=lsp level=warning limit=20
```

The filters are `source`, `level` (`debug`, `info`, `warning`, or `error`; exact match), `category`, `operationId`, and `limit`. The report shows a one-line summary such as `3 events — lsp/rewrite +2 more`; expand it to see each event with its time, level, source and category, message, and data.

The agent reads the same events with the `debug` tool, for example when you ask:

- "Why did Code Intelligence fall back to text search? Check the debug events."
- "Read the warning events from session file `<path>`."

The tool returns the matching events, newest first, and says whether the limit or unreadable lines left events out. Codemode scripts get the events as structured data.

How events are kept:

- Pi keeps the newest events of the current session in memory, 100 by default. A new session, `/reload`, `/resume`, or a fork clears them. When the buffer is full, `debug`-level events go first, so frequent timings do not push out warnings and errors.
- Events at **Persist Level** (default `info`) and above are also written, sanitized, to the session file. To read them later, pass `sessionFile=<path>` to `/supi-debug`, or ask the agent to read the session file. This works only for events recorded while capture was on.
- While capture is on, each session start records one `runtime-provenance` event with the SuPi version. When SuPi runs from its own repository checkout, the event also holds the Git commit and whether tracked files changed.
- `/supi-context` shows the event count per level and source in its **Debug** section.

### Check how tool results render

The opt-in `tui_render` tool lets the agent check its own changes to a tool renderer instead of asking you for screenshots. It renders one stored tool result from the current session branch with the real renderers and theme, collapsed or expanded, at a given width. It works for every tool, including built-in, extension, and MCP tools, and never runs the rendered tool.

Turn on **Debug → TUI Render Tool** in `/supi-settings`. Then ask, for example: "Render the last `code_health` result expanded and check that errors use the error color." After you change a renderer, run `/reload`; the next render uses the new code.

You can also ask: "Show the last Bash Land call as if it had run for two seconds without output." With SuPi Extras, the compact Land row uses that time for its spinner and counter. Other views report when they cannot show the requested time. This simulation does not replay the original output or test live timer updates.

### Find prompt-cache regressions

Pi shows live cache statistics; turn on Pi's `notices.cacheMisses` setting for cache-miss notices in the transcript. This package adds two views:

- `/supi-cache-history` shows input, cache reads, cache writes, and hit rate for each request on the current branch, with known causes from old session records.
- `/supi-cache-forensics` searches the active branches of your past sessions in all projects. It finds the largest hit-rate drops and groups them by cause: model changes, compactions, branch summaries, prompt changes, idle gaps, and unknown causes.

![Cache history report](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-cache-history.png)

`/supi-cache-forensics` accepts these flags:

| Flag | Default | Meaning |
|---|---|---|
| `--pattern` | `breakdown` | `breakdown` counts findings by cause, `hotspots` shows the largest drops, `correlate` shows the tool calls before each drop, `idle` shows drops after long gaps |
| `--since` | `7d` | How far back to search |
| `--min-drop` | `0` | Additional minimum drop in percentage points for `breakdown` and `hotspots` |
| `--limit` | `50` | Maximum findings, up to 200 |

![Cache forensics report](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-cache-forensics.png)

`breakdown` counts the same drops as `hotspots` before the list limit applies. A model change counts only if the hit rate falls. Native compactions and branch summaries reset the comparison, so the first request after either event sets a new baseline instead of counting as a drop.

The opt-in `cache_forensics` tool gives the agent the same four patterns. Turn on **Cache Forensics → Cache Forensics Tool** in `/supi-settings`. The tool replaces commands and paths with structural fingerprints before the result reaches the model.

### Give feedback on the tools after a task

After a task, run `/supi-tooling-retro`. The agent writes a compact retrospective of the SuPi tools and instructions it used: what helped, what fell short, what was missing, and what was noisy. When the session has Code Intelligence (`code_*`) or `codemode` tools, a **Tool selection** section lists the moments where they would have fitted but the agent used another tool. Each proposal names a mechanism and prefers a check or a tool change over more guidance text. If the agent is still working, the command waits until it is idle.

The command first asks where the retrospective runs:

- **Side branch** (default; also used in print mode): the retrospective runs on a branch of the session tree. Afterwards the command goes back to where it started and shows the report there, outside the agent's context. To discuss the report, open the branch with `/tree`; the `all` filter (`Ctrl+A`) shows the fork.
- **Main path**: the retrospective runs as a normal turn. The prompt and the report stay in the agent's context, so you can discuss the report or act on it directly.

Press `Esc` in the dialog to cancel. When Debug capture is on and **Persist Level** is `info` or lower, a completed report is stored in the session file, so you can gather it later. Otherwise the command says that the report is not stored.

### Collect retrospectives from delegated runs

With **Debug → Agent Run Retrospectives** on, every Delegation Run of `supi-agent` and every Reviewer Run of `supi-review` that completes normally writes a self-assessment after it returns its result. This requires the same capture and persist level as stored tooling retrospectives. The report includes its own token usage and the measured run metrics, such as duration, turns, and tool calls. It is self-reported feedback, not verified savings.

### Gather past retrospectives

Start the `gather-retrospectives` skill with a question:

```text
/skill:gather-retrospectives collect feedback from delegated runs in this workspace
```

It collects stored Agent Run retrospectives and `/supi-tooling-retro` reports from your session files and writes a summary of at most 250 words: the main themes with their counts and sources, positives, and measured effort. By default it reads sessions of the current directory tree from all dates; other projects need an explicit scope, and it asks when the scope is open. Sibling worktrees of one repository count as one project. Theme counts come from a classifier and can vary between runs. The skill checks a sample of matches and flags or withholds unreliable counts.

When analyzing themes, the skill saves the original decisions in `analysis.json` beside `evidence.json`. Ask the skill to replay those two files to recover counts and citations without another model call or session scan. Output is temporary by default. Specify a local output directory to keep the files, and keep them private.

Ask “Which recurring problems have been fixed?” in the same session, or request a comparison with issues and commits when gathering. The skill checks each finding against the responsible repository and reports the evidence separately. It reads Git history and uses the GitHub CLI for tracker access, without posting reports or changing issues. A closed issue alone does not prove a fix.

The skill records when it last gathered for a scope, so you can ask later for only newer reports. Reports from `/supi-tooling-retro` runs before the command stored them are not found.

### Measure past tool usage and conversations

Start the `session-analytics` skill with a question:

```text
/skill:session-analytics how often did agents call code_find in the last 30 days, and in how many sessions was it available?
```

The agent exports tool calls, tool availability per session, debug-event sizes, or messages from your session files to a JSONL file and counts them in a script. Abandoned branches count too. The message export lists your prompts with the skills you started via `/skill:`, the skills the agent loaded itself, and the assistant text and thinking that mention a term, for retros such as `/skill:session-analytics which sessions used impeccable, and what did the agent say about ui-design?`

Pi does not select either skill by itself; start them with `/skill:<name>`.

## Settings

The package adds two pages to `/supi-settings`. Changes apply to the running session. Project values of **Agent access**, **Agent Run Retrospectives**, and **Persist level** apply only in a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; the other settings apply from any project.

**Debug** (config section `debug`):

| Setting | Key | Default | Effect |
|---|---|---|---|
| Enabled | `enabled` | off | Capture debug events. Turning it off clears the kept events. |
| Agent Access | `agentAccess` | `sanitized` | What the `debug` tool returns: `off`, `sanitized`, or `raw` data of the current session |
| Max Events | `maxEvents` | `100` | Events kept in memory (50, 100, 250, or 500) |
| Persist Level | `persistLevel` | `info` | Lowest level written to the session file. `debug` also writes frequent timing events, which can add hundreds of MB across sessions. |
| Agent Run Retrospectives | `agentRunRetrospectivesEnabled` | off | Ask each completed Delegation and Reviewer Run for a self-assessment |
| TUI Render Tool | `tuiRenderTool` | off | Give the agent the `tui_render` tool |

**Cache Forensics** (config section `cache`):

| Setting | Key | Default | Effect |
|---|---|---|---|
| Cache Forensics Tool | `agentToolEnabled` | off | Give the agent the `cache_forensics` tool |
| Regression Threshold | `regressionThreshold` | `25` | Drop in percentage points that counts as a finding with unknown cause |
| Idle Threshold | `idleThresholdMinutes` | `5` | Minutes between requests after which a drop counts as idle |

The thresholds are also read from the old `cache-monitor` section.

## Context cost

The `debug` tool is in every request, also while capture is off. The other two tools cost tokens only after you turn them on, and the commands and skills cost tokens when you run them. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~300 tokens for `debug` |
| Opt-in | ~450 tokens for `tui_render` after you turn on **TUI Render Tool**; ~350 tokens for `cache_forensics` after you turn on **Cache Forensics Tool** |
| When used | A `debug` call or a `/supi-debug` report adds the selected events as text; use filters and `limit` to keep it small. `cache_forensics` returns at most 50 findings by default and writes larger results to a temporary file. On the main path, `/supi-tooling-retro` adds a prompt of ~2,250 tokens (~2,950 with `code_*` or `codemode` tools) and the report. `gather-retrospectives` adds ~6,300 tokens of instructions and at most 16 KB of reports per collector page, plus ~950 tokens of instructions only for the optional comparison; `session-analytics` adds ~2,050 tokens of instructions. |
| Outside your conversation | On the side branch, `/supi-tooling-retro` sends one or more model requests with your conversation and the prompt. **Agent Run Retrospectives** adds one model request at the end of each completed Delegation or Reviewer Run, with that run's context. When delegation is available, `gather-retrospectives` starts a reader per project and source. Each reader sends model requests with its reports and any approved repository context it reads. |

To reduce the cost, hide `debug` for one session with `/supi-capabilities` from `supi-extras`, or uninstall the package when you do not debug SuPi.

## Requirements, limits, and privacy

- The package keeps its data in memory, in your session files, and in temporary files. Retrospectives use model requests through Pi. Only when you request a comparison, the skill instructs the agent to query GitHub with public component names and generic symptom terms, never report text or private paths.
- **Sanitized data:** the package removes secret keys and secret-looking values, such as tokens, passwords, API keys, authorization headers, and URL credentials, on a best-effort basis. Events written to the session file and events read from a session file are always sanitized. With **Agent Access** set to `raw`, the agent can read unsanitized data of the current session.
- **Identifying data:** events are not anonymized. LSP events, for example, contain the workspace path, server names, workspace-relative file paths, and LSP method names. Retrospectives and stored reports can contain task details. Keep session files and reports private.
- `/supi-cache-forensics`, `cache_forensics`, and the skills read the session files of your Pi installation; forensics reads all projects. They never change session files.
- `tui_render` works only in the interactive terminal UI; it fails in print, JSON, and RPC mode. It sees only tools that the terminal drew after SuPi Debug loaded.
- The skills need Node.js and shell access for the agent. The optional comparison uses Git for local history and an authenticated `gh` for GitHub access.

## Troubleshooting

- **"SuPi debug event capture is disabled"**: turn on **Debug → Enabled** in `/supi-settings`, then reproduce the problem. Events from before that time are not recorded.
- **"Agent access to SuPi debug events is disabled"**: set **Debug → Agent Access** to `sanitized`.
- **`tui_render` uses an old renderer or does not find a tool**: run `/reload`, then let the tool show once in the transcript. A call made inside another tool, such as `tools.read()` in a `codemode` script, has no stored result; the error names the parent call to render instead.
- **Your own `supi-tooling-retro.md` prompt template does not run**: the `/supi-tooling-retro` command takes precedence. Rename the template.
- **Warning about `@mrclrchtr/supi-cache`**: that package is now part of SuPi Debug. Remove it with `pi remove npm:@mrclrchtr/supi-cache`.
- **Load-status logging for test harnesses**: set the environment variable `SUPI_LOG_STATUS=1`. The package then writes the registered and active tools and commands to stderr as a `SUPI_STATUS` line and to the session file.
