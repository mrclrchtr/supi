# Changelog

## [23.1.0]

- `gather-retrospectives` groups readers by project and source in one batch when capacity allows and checks findings against approved local checkouts when available.

## [23.0.0]

- **Breaking:** The `debug` tool and `/supi-debug` command treat a leading `@` in `sessionFile` literally. Use `logs/session.jsonl` instead of `@logs/session.jsonl` for a file under `logs`.

- `gather-retrospectives` computes metrics from a fixed selection and counts each run only once across tool families ([#919](https://github.com/mrclrchtr/supi/issues/919)).
- Replay `gather-retrospectives` theme counts and citations from local evidence and analysis files without rescanning sessions or calling a model ([#920](https://github.com/mrclrchtr/supi/issues/920)).
- Ask `gather-retrospectives` to check recurring findings against issues and commits in a separate read-only report ([#921](https://github.com/mrclrchtr/supi/issues/921)).
- `gather-retrospectives` checks sampled hits against report text and qualifies or withholds unreliable theme counts ([#918](https://github.com/mrclrchtr/supi/issues/918)).

## [22.0.0]

- Preview a running tool call with `tui_render` without executing it again. With SuPi Extras, check the compact Bash Land spinner at a chosen elapsed time ([#899](https://github.com/mrclrchtr/supi/issues/899)).

## [21.0.0]

- **Breaking:** Global **Debug** and **Cache Forensics** settings, including the legacy `cache-monitor` section, now follow Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [20.2.0]

- `cache_forensics` and `/supi-cache-forensics` now count only measurable hit-rate drops in `breakdown` and apply the same minimum drop as `hotspots`. Model changes without a drop and cache resets no longer inflate cause totals ([#719](https://github.com/mrclrchtr/supi/issues/719)).

## [20.0.0]

- **Breaking:** project values of `debug.agentAccess`, `debug.agentRunRetrospectivesEnabled`, and `debug.persistLevel` apply only in a trusted project. A project counts as trusted when Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; Pi trusts a project with only `.pi/supi/` without asking. Otherwise your global values apply and Pi warns once per session. The other Debug and Cache Forensics settings apply from any project. To keep project values in your own repository, run `/trust` in it once, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753)).
- `session-analytics` no longer forbids reading session files directly. When no export kind covers a question, such as user prompts or assistant text, the skill reads them with `rg -l` and `jq` instead of printing raw lines, quotes paths behind `--`, and describes the session file schema, so the agent no longer probes it first ([#764](https://github.com/mrclrchtr/supi/issues/764)).
- `session-analytics` exports conversations for qualitative retros: the `messages` kind writes one line per user prompt, assistant text or thinking block, and skill the agent loaded itself by reading its `SKILL.md`. Expanded `/skill:` blocks in prompts become a `skills` list, so a prompt reads as `skills: ["impeccable"]`, `text: "critique src/pages/home.tsx"`. `--match <regex>` keeps only text and thinking blocks that mention a term and exports 250 characters around the first match with a `matchCount`; prompts and skill loads are always exported, so a script can select sessions by skill ([#764](https://github.com/mrclrchtr/supi/issues/764)).

## [19.0.0]

- With codemode on, the `resolves to` line that Pi appends to the `cache_forensics` description in every request shrinks from 1,248 to 403 characters (about 310 to 100 estimated tokens). It now lists the field names of the three result shapes instead of the full output type. The output schema lists the breakdown, findings, and spill results side by side instead of nesting the first two in an inner union; the returned values are unchanged ([#727](https://github.com/mrclrchtr/supi/issues/727)).

## [18.0.0]

- **Breaking:** The `cache_forensics` tool is off by default, so it no longer adds about 500 tokens to every request. Migration: to keep using it, enable **Cache Forensics Tool** under **Cache Forensics** in `/supi-settings`, or set `"cache": { "agentToolEnabled": true }` in `~/.pi/agent/supi/config.json` or `.pi/supi/config.json`. `/supi-cache-forensics` is unchanged.

## [16.0.0]

- `/supi-tooling-retro` now asks why the task used or did not use Code Intelligence (`code_*`) and `codemode`, for the families among the session's active tools. A **Tool selection** section lists one line per moment where such a tool fit, `- <family> | <question> | <tool> | <code> | <note>`, or `- <family> | No such moment.`, with the same codes and wording as Agent and Reviewer Run retrospectives. Reports from this prompt carry `promptRevision` 5 ([#687](https://github.com/mrclrchtr/supi/issues/687)).
- `gather-retrospectives` parses these Tool Selection lines from every producer. Each report in the evidence file and `--export` lines carries `toolSelection` (`status`, `moments`, `noMoment`, `invalidLines`), and the summary counts the codes per producer, prompt revision, and family (`toolSelection`), so the skill reads them from fields instead of classifying prose.

## [15.0.0]

- Failed Agent Run retrospectives record why they failed (`failureReason`: `tool-call`, `request-limit`, `prompt-rejected`, `provider-error`, or `no-response`). `gather-retrospectives` carries the reason into the evidence file and `--export` lines, and its summary counts failed reports per reason (`byFailureReason`). Failed reports recorded before this version count as `unknown`.

## [14.3.0]

- `gather-retrospectives` attributes each report to a project: the main working tree of the Git repository its session ran in, so sibling worktrees count as one project. The collector summary lists reports per project (`byProject`), and `--export` lines carry `project` and `session`. Evidence files written by earlier versions show each working directory as its own project.
- `gather-retrospectives` carries `metrics.availableTools`, the tools a delegated or Reviewer Run started with, into the evidence file and the `--export` lines. Reports written before retrospective prompt revision 3 do not have it.
- The `gather-retrospectives` summary ranks themes by report count and gives each as a share of its producer's reports, with the number of sessions and, when several projects are mixed, the project it comes from. It names the concrete symptom, reports a proposal only when the cited report states one, moves citations into one source line, and adds the measured effort per producer. Questions the retrospective prompt asks, such as Code Intelligence use, are reported separately by the reasons given, next to the call count from the recorded metrics. The summary details at most seven themes and names every further theme with its count and every dropped theme with the reason; its limit is 250 words instead of 200, not counting the source and evidence lines.

## [14.2.0]

- `gather-retrospectives` carries the task `metrics` that delegated and Reviewer Run reports now record (duration, turns, tool executions and errors, executions per tool name, tokens, cost) into the evidence file and the `--export` lines, together with the run `label`. Older reports have no metrics.
- `/supi-tooling-retro` now asks where the retrospective runs. **Side branch** keeps the previous behavior and is preselected; without dialog support it is used automatically. **Main path** runs it as a normal turn, so the prompt and report stay in context for follow-up prompts. It stores the report the same way but adds no separate report entry. Dismissing the dialog cancels the command.
- `/supi-tooling-retro` now also looks for slow navigation, information the agent could not reach, and instructions that did not change its behavior. Each category is reported only when its trigger occurred in the task. Proposals name a mechanism and prefer a deterministic check or a tool change over new guidance text. Reports from this prompt carry `promptRevision` 2.

## [14.1.0]

- `gather-retrospectives` accepts `--workspace` more than once to collect several directory trees, such as a repository and its sibling Git worktrees, into one snapshot. The combined set has one last-gather marker, regardless of argument order. The skill now checks `git worktree list` before asking for scope and recommends including sibling worktrees when they exist, since delegated and review sessions often run there.
- `gather-retrospectives` also reads the answers under headings that every report shares, such as the Code Intelligence section, which the heading-based grouping skipped.
- The `gather-retrospectives` summary now reports every theme with at least two hits and exact counts, cites reports with a readable session timestamp and line instead of truncated file names, and is written directly in the reply language.

## [14.0.0]

- **Breaking:** `/supi-tooling-retro` is now an extension command instead of a prompt template. With Debug capture enabled and persisted (`persistLevel` at `info` or lower), each normally completed report is stored as a `tooling-retrospective` Debug event, and `gather-retrospectives` collects it as a third source, `--source supi-debug`; the default still gathers all sources. Aborted, failed, or truncated reports are not stored. Without active persistence the command still runs and says the report is not stored. If the agent is busy, the command waits until it is idle. The retrospective now runs on a side branch: afterwards the session returns to where it was, the report stays visible as a display-only entry, and the next prompt continues without the retrospective in the agent's context; use `/tree` to revisit the side branch. Reports written before this release are not collected ([#608](https://github.com/mrclrchtr/supi/issues/608)). Migration: a prompt-template override named `supi-tooling-retro.md` no longer applies, because extension commands take precedence over templates. Rename the override, for example to `my-tooling-retro.md`, and invoke it as `/my-tooling-retro`; its reports are not stored.
- Live `debug` and `/supi-debug` queries keep `info`, `warning`, and `error` events longer. When the retained buffer (`maxEvents`, default 100) is full, the oldest `debug` event is dropped first, and higher-level events keep at most half of the buffer. Before, a few tool calls produced enough per-request LSP timings to push out a summary such as `workspace-symbol.warm-pass` within seconds; it was then only readable from the session file.
- One high-volume category no longer pushes every other category out of the live buffer. Eviction now drops the oldest event of the most frequent source and category, so rare `debug` events such as `workspace-symbol.warm-probe` stay retained next to the newest `request.timing` events. Session file persistence is unchanged ([#619](https://github.com/mrclrchtr/supi/issues/619)).
- The `gather-retrospectives` skill is now user-invoked only (`/skill:gather-retrospectives`); the agent no longer loads it on its own, because it reads many past sessions.

## [13.0.0]

- New `session-analytics` skill, invoked with `/skill:session-analytics`: exports tool calls (with failure-pattern filtering and the agent's next calls), per-session tool availability, or debug-event sizes from past sessions as JSONL for scripted aggregation, replacing ad-hoc grep pipelines over session storage ([#601](https://github.com/mrclrchtr/supi/issues/601)).
- **Breaking:** Absorbs the former `@mrclrchtr/supi-cache` package: `/supi-cache-history`, `/supi-cache-forensics`, the `cache_forensics` tool, and the **Cache Forensics** settings now ship with SuPi Debug. Migration: run `pi remove npm:@mrclrchtr/supi-cache` and install `@mrclrchtr/supi-debug`; the `cache` config section is unchanged. While `@mrclrchtr/supi-cache` is still declared in user or trusted project settings, SuPi Debug shows one warning per Pi process with the exact `pi remove` command, adding `--local` for project declarations ([#596](https://github.com/mrclrchtr/supi/issues/596)).
- Session files now persist only Debug events at `info` level or above by default. Per-file Tree-sitter timings, per-request LSP timings, and other `debug`-level telemetry stay in the live buffer, which cuts session file growth sharply ([#591](https://github.com/mrclrchtr/supi/issues/591)). Set the new `persistLevel` setting to `debug` to keep persisting them. Rare LSP recovery, runtime recovery/retirement transitions, and Structural Worker restart events now use `info` or `warning`, so they are still persisted.
- `gather-retrospectives` adds `--read <evidence> --export <file.jsonl>`, which writes every selected report in full, one per line, so large snapshots can be analyzed in a script instead of paged through 16 KB displays.
- The skill adds a theme-finding step: extract headings, define themes, count them with the Jev classifier, and recheck low-confidence hits.
- Collector output adds `scope.recordSkipReason`, which explains why no last-gather marker was recorded. `--since` without an earlier marker reports `since-without-previous-gather`.
- New opt-in `tui_render` tool: it renders a tool result from the current session branch as the TUI shows it, so an agent can check rendering changes itself. It works for any tool, collapsed or expanded, as plain text, raw ANSI, or theme-token markers such as `[success]3[/success]`. Enable **TUI Render Tool** (`tuiRenderTool`) in the **Debug** settings ([#604](https://github.com/mrclrchtr/supi/issues/604)). In the transcript, a collapsed `tui_render` call shows a one-line summary and a preview of the rendered result lines. For a tool that ran only inside another tool, such as a `codemode` script, it names the parent row to render instead.
- Truncated `cache_forensics` reports are now written to one private per-user directory, `$TMPDIR/supi-<uid>/`, instead of a new `supi-*` directory per call. Identical content reuses one file. SuPi never deletes these files; the OS temp purge does ([#597](https://github.com/mrclrchtr/supi/issues/597)).

## [12.0.0]

- **Breaking:** `debug` rejects unknown parameters instead of ignoring them, and `limit` must be at least 1.
- The `level` and `operationId` schemas no longer send a stray `~optional` keyword to the provider.
- Codemode now lists the `debug` tool under a `debug` namespace heading, so scripts can find them with `describeNamespace("debug")` or `searchTools(query, { namespace: "debug" })`. It is annotated read-only ([#582](https://github.com/mrclrchtr/supi/issues/582)).

## [11.4.0]

- With Debug capture enabled, each session start, reload, resume, or fork records a `runtime-provenance` event with the package version and, when SuPi runs from its own Git checkout, the commit, commit time, and whether tracked files had uncommitted changes.
- The `gather-retrospectives` skill accepts `--since-commit <rev>` to keep only reports from sessions that ran that commit or newer; reports without provenance are excluded and counted. Reports also show the retrospective `promptRevision` and, when recorded, the session's commit and dirty state.
- The `gather-retrospectives` skill now asks for the workspace, time range, and source before collecting when the request leaves the scope open.
- `gather-retrospectives` remembers when each scope was last gathered; `--since-last` collects only reports added since then, and `--no-record` leaves that marker unchanged.

## [11.3.0]

- Added package-specific release notes for SuPi Debug event capture and inspection.
