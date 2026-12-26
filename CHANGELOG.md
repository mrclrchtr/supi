# Changelog

## [23.0.0](https://github.com/mrclrchtr/supi/compare/v22.0.0...v23.0.0) (2026-12-26)

SuPi 23 adds resumable reviews and independent second opinions, makes command results easier to scan, and lets you reproduce retrospective reports.

### ⚠ BREAKING CHANGES

- **Review reports:** `review_run` and `agent_result` now return a compact index instead of inline summaries and finding descriptions. Update prompts and scripts to read the indicated report ranges for findings or the full report for summaries. Consumers of `structuredContent` need no changes. ([#898](https://github.com/mrclrchtr/supi/issues/898))
- **Tool paths:** A leading `@` is now part of the name in tool paths and `resolveToolPath`. Replace `@src/file.ts` with `src/file.ts` unless the directory is named `@src`. For ambiguous recorded paths, Preview shows the stored image. Use `./@pics/photo.png` to open the current file.

### Review

- Choose a model and thinking level per review profile. Configure additional reviewers with their own time limits, or clear inherited settings for one project.
- Request a standalone second opinion or enable the **Review pilot** to launch authorized reviewers alongside a committed change review. The pilot is off by default. When enabled, locally available slots can incur charges and send private evidence to their providers without another prompt. Compare findings, coverage and costs in the local report. ([#923](https://github.com/mrclrchtr/supi/issues/923), [#930](https://github.com/mrclrchtr/supi/issues/930))
- Resume an interrupted reviewer on the original snapshot after a timeout or temporary provider outage without rerunning completed tasks. Second opinions keep their original model and get a submission reminder at 80% of their time limit. ([#878](https://github.com/mrclrchtr/supi/issues/878), [#938](https://github.com/mrclrchtr/supi/issues/938), [#937](https://github.com/mrclrchtr/supi/issues/937))
- Verify fixes across all change tasks with one reference, including after an amend that keeps the same sole parent and review criteria. Results distinguish partial verification from a full review and explain when a new review is required. ([#912](https://github.com/mrclrchtr/supi/issues/912), [#922](https://github.com/mrclrchtr/supi/issues/922), [#906](https://github.com/mrclrchtr/supi/issues/906))
- Use GitHub issue bodies or selected sections as review criteria. SuPi fetches each issue once per review with your `gh` credentials and refreshes it on follow-up. Selected text goes to reviewer providers and may be saved in your session. ([#877](https://github.com/mrclrchtr/supi/issues/877))
- The standards reviewer checks workflow changes against existing guidance. Supported models use stricter submission formats, and provider errors explain model failures without quoting private messages.

### Agents & terminal

- Agents check unclear scope before editing and suggest a smaller assignment when needed. Returning to an earlier session branch preserves pending results for collection. ([#883](https://github.com/mrclrchtr/supi/issues/883))
- Failed review batches return finished reports and usage. If cleanup fails, SuPi identifies leftover worktrees and gives recovery commands. Canceling setup stops child processes too.
- Compact rows show process outcomes and the models behind agent, review and consultation results. Expand a process to see the command. Codemode highlights failed Bash commands even in clipped batches and preserves status in exports.
- Background commands and review text no longer get restricted to one character on providers that match entire fields against their schemas. Land progress stays visible with `--timeout` and `--retries`.

### Code Intelligence & retrospectives

- `code_health` detects eligible files added between startup and the first directory refresh. It warns when the initial inventory was unavailable. Check changed files individually for fresh diagnostics. ([#913](https://github.com/mrclrchtr/supi/issues/913), [#931](https://github.com/mrclrchtr/supi/issues/931))
- `gather-retrospectives` computes metrics from a fixed selection, checks sampled findings against report text and replays counts and citations locally without another model call. On request, it compares recurring findings with issues and commits. ([#918](https://github.com/mrclrchtr/supi/issues/918), [#919](https://github.com/mrclrchtr/supi/issues/919), [#920](https://github.com/mrclrchtr/supi/issues/920), [#921](https://github.com/mrclrchtr/supi/issues/921))

### Skills & runtime

- The commit skill reuses verified edits and retrieves missing staged diff content. The code review skill loads follow-up guidance only for repeated reviews. ([#846](https://github.com/mrclrchtr/supi/issues/846), [#934](https://github.com/mrclrchtr/supi/issues/934), [#935](https://github.com/mrclrchtr/supi/issues/935))
- With Codemode active, agents look up symbols or headings before returning source excerpts. Suggestions for English messages stay in English. ([#848](https://github.com/mrclrchtr/supi/issues/848))
- Updated Pi to 1.12.0.

## [22.0.0](https://github.com/mrclrchtr/supi/compare/v21.1.0...v22.0.0) (2026-12-21)

SuPi 22 adds background Bash commands, lets reviewers verify specific fixes, and moves compact Codemode rows from Extras to Codemode.

### ⚠ BREAKING CHANGES

- **Compact Codemode rows:** If you relied on Extras for compact rows, run `pi install npm:@mrclrchtr/supi-codemode` and then `/reload`. Codemode now enables compact rows by default. To keep Pi's native view, set `codemode-view.compact` to `false`. Existing preferences still apply.

### Bash & Codemode

- Start Bash commands in the background with `supi-processes`. Get notified when a command finishes or its output matches a rule. Use `/supi-processes` to follow logs or stop a command, and `process_result` to retrieve selected lines and the exit status ([#838](https://github.com/mrclrchtr/supi/issues/838), [#871](https://github.com/mrclrchtr/supi/issues/871)).
- Run independent commands with `tools.bash_batch()` and get exit statuses and Unicode-safe previews in input order, with links to full output. Compact rows list commands or labels when space permits ([#900](https://github.com/mrclrchtr/supi/issues/900)).
- With Pi Patches, long Codemode lines show both ends and a path to the full text. If a script fails, the recovery hint distinguishes discarded `store()` writes from tool calls that already took effect.
- Extras shows live `devkit land --jsonl` phases, retries, per-commit checks and timeouts in Bash rows. Expand a row for timings, diagnostics and check output grouped by attempt ([#897](https://github.com/mrclrchtr/supi/issues/897)).

### Reviews & Agents

- Use `review_run` with `verify` to ask the same reviewer to check fixes and their effects on an eligible saved change review. Progress carries forward, but a partial check never counts as a full pass. Use `continue` for a full reassessment ([#888](https://github.com/mrclrchtr/supi/issues/888), [#890](https://github.com/mrclrchtr/supi/issues/890), [#905](https://github.com/mrclrchtr/supi/issues/905)).
- `agent_result` returns structured task progress and results. Repeated review results are marked on the current branch without counting usage twice ([#889](https://github.com/mrclrchtr/supi/issues/889)).
- If a review criteria section is missing, `review_run` suggests valid heading paths to copy into the retry ([#902](https://github.com/mrclrchtr/supi/issues/902)).
- Isolated `agent_run` tasks inherit the parent session's Pi retry settings. Ambient profiles still use their working directory's settings ([#907](https://github.com/mrclrchtr/supi/issues/907)).

### Skills & Debugging

- The `implement` skill follows the repository's review policy. On a clean worktree, `code-review` reviews pinned commits.
- The `commit` skill pages through large staged patches with a stable diff ID so you can check coverage before committing ([#895](https://github.com/mrclrchtr/supi/issues/895)).
- Preview a running tool row at a chosen elapsed time with `tui_render` without executing the tool again ([#899](https://github.com/mrclrchtr/supi/issues/899)).

## [21.1.0](https://github.com/mrclrchtr/supi/compare/v21.0.0...v21.1.0) (2026-12-18)

SuPi 21.1.0 makes repeat reviews clearer, releases language servers after interrupted startup, and shows `devkit land` progress in collapsed Bash rows.

### Reviews & Agents

- Reviewers now use the calling session’s instruction file names and automatic exclusions without granting trust to the temporary workspace ([#756](https://github.com/mrclrchtr/supi/issues/756)).
- Review Follow-ups now check evidence from the current round even when a tool call reuses an ID from an earlier round ([#887](https://github.com/mrclrchtr/supi/issues/887)).
- If Git exits before reading all input, reviews now report the Git failure instead of crashing with `EPIPE`.
- The `code-review` skill now explains what changed since the last review and why it checks the full change or just the fix. A fix-only verdict no longer counts as a required full integration review ([#843](https://github.com/mrclrchtr/supi/issues/843)).
- Agents and reviewers now release language servers if extension setup fails or is canceled. Other sessions using the same server stay connected ([#881](https://github.com/mrclrchtr/supi/issues/881)).

### Bash

- Collapsed rows for simple `devkit land` calls show the target worktree and status. While the command runs, they show elapsed time when space permits and prioritize the worktree number in narrow terminals. On replay, failed calls and commands without an explicit target keep the original Bash view ([#896](https://github.com/mrclrchtr/supi/issues/896)).

## [21.0.0](https://github.com/mrclrchtr/supi/compare/v20.3.0...v21.0.0) (2026-12-16)

SuPi 21 lets reviewers recheck fixes, keeps global settings separate for each Pi agent directory, and opens images from any tool in macOS Preview.

### ⚠ BREAKING CHANGES

- After an early failure, `review.recoveryModel` can now inspect the frozen target with the reviewer's tools, including `bash`. **Before upgrading, set `review.recoveryModel` to `disabled`** unless you authorize that access and the cost of a new inspection. A file list alone no longer qualifies as evidence for a verdict ([#823](https://github.com/mrclrchtr/supi/issues/823)).
- Global settings now follow Pi's active agent directory. If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, **copy the settings you want** from `~/.pi/agent/supi/config.json` to `<agent-dir>/supi/config.json` and run `/reload`. SuPi does not copy, merge, or fall back to the old file. The default path is unchanged. For tests, replace `homeDir` overrides with `PI_CODING_AGENT_DIR`.

### Review & agents

- Ask the same reviewer to recheck fixes with `review_run` and `tasks: [{ continue: { conversationId } }]`. It keeps the original assignment and change base, checks the new snapshot against current criteria, and explains what happened to each earlier finding. Fresh reviews remain the default ([#847](https://github.com/mrclrchtr/supi/issues/847), [#849](https://github.com/mrclrchtr/supi/issues/849), [#850](https://github.com/mrclrchtr/supi/issues/850), [#851](https://github.com/mrclrchtr/supi/issues/851)).
- Track findings across rounds with stable references such as `F1 → F2 · open`. If a follow-up lacks evidence from the current snapshot, the reviewer gets one chance to supply it. Reports explain any remaining gaps, and the TUI hides sensitive revision details from errors.
- Collect background results with `agent_result` before continuing. Failed or canceled attempts leave the last successful conversation available. Saved reviewer context travels with session copies and exports, even when replay auditing is off ([#852](https://github.com/mrclrchtr/supi/issues/852), [#853](https://github.com/mrclrchtr/supi/issues/853)).
- Enable **Review → Review pilot** in a trusted project to record finding assessments with `review_feedback`. Run `node scripts/review-pilot-report.mjs` from a SuPi checkout to compare models by thinking level, profile, and review mode. The pilot is off by default and stops recording when you turn it off ([#860](https://github.com/mrclrchtr/supi/issues/860), [#854](https://github.com/mrclrchtr/supi/issues/854)).
- `/agents` now shows the model and thinking level in the run list and each run header.

### Engineering skills

- `to-tickets` turns a plan, spec, or conversation into tickets with explicit blockers. It groups tightly coupled work and gives shared activation its own integration ticket.
- `implement-spec` follows your repository's branch and integration workflow and leaves final checks to whoever lands the work ([#840](https://github.com/mrclrchtr/supi/issues/840)).
- `implement` reviews all commits made in the session. For repeat reviews, `code-review` narrows the comparison to fixes only when it can verify the previous snapshot and coverage of every applicable review area.
- `domain-modeling` preserves decisions that still apply when a new architecture decision record replaces only part of an earlier one.

### Images & questions

- In fullscreen Pi on macOS with Kitty graphics support, click any inline tool image to open it in Preview, even when a result contains several images. A single `read` image opens the original file; other images open as temporary copies.
- `ask_user` opens choice questions without a retry when the agent supplies `options` but omits `type: "choice"`.

## [20.3.0](https://github.com/mrclrchtr/supi/compare/v20.2.0...v20.3.0) (2026-12-15)

SuPi 20.3.0 adds reusable review profiles, recovery tools for Codemode scripts, an optional input frame and Exa web search.

### Code review

- Run change reviews with the built-in `standards`, `spec` and `states` profiles, or add project profiles that reuse or replace their instructions ([#817](https://github.com/mrclrchtr/supi/issues/817), [#826](https://github.com/mrclrchtr/supi/issues/826)).
- Select whole files or Markdown sections as review criteria. Reviewers see full heading paths and changes to rule files. Relative symlinks, including skill aliases, work within the frozen snapshot ([#835](https://github.com/mrclrchtr/supi/issues/835)).
- `review_run` lists matching paths for ambiguous headings and reports inaccessible profile directories and workspace startup failures.
- The `code-review` skill checks reachable states when workflows change, explains skipped checks and carries earlier decisions into repeat reviews ([#746](https://github.com/mrclrchtr/supi/issues/746), [#827](https://github.com/mrclrchtr/supi/issues/827)).

### Codemode

- Page through large text files with `read_page` and retrieve the source of a failed script with `failed_script`.
- SuPi checks tool names before running simple scripts and direct calls in Promise batches. Successful scripts now identify rejected Bash calls and nonzero exits by call number without exposing commands or output ([#816](https://github.com/mrclrchtr/supi/issues/816)).

### Editor

- Enable **Input → Frame** in `/supi-settings` for a rounded border and a colored π prompt. The frame switches live, respects project overrides and works without prompt suggestions.
- Ghost text no longer overlaps autocomplete menus or lingers after the editor is released.

### Agents & skills

- Agent profiles leave search, verification and citation preferences to the task. The implementation skills coordinate focused checks and run broader checks once on the integrated changes.
- Architecture reports use the project's domain terms alongside the vocabulary from `codebase-design`.

### Web & dependencies

- Set `web.webSearchProvider` to `exa` and export `EXA_API_KEY` to search without `bx`. Brave remains the default. If Exa ignores a requested filter, the search fails instead of returning unfiltered results.
- Updated `unpdf` to v3 for PDF extraction and `marked` to 18.4.1 for Markdown parsing.

## [20.2.0](https://github.com/mrclrchtr/supi/compare/v20.1.0...v20.2.0) (2026-12-13)

SuPi 20.2.0 guards against accidental file truncation, adds optional Codex usage tracking, and makes cache reports more accurate.

### File safety

- To prevent losing the unread part of a file, SuPi blocks `write` when Pi’s continuation note from a shortened `read` appears on a line of its own. The message suggests using `edit` or reading the whole file first. This also protects writes from `codemode`, Agent Runs, and Reviewer Sessions.

### Codex & Cache Forensics

- Enable **Footer → Codex usage** in `/supi-settings` to see the percentage used in each subscription window and the local reset time for the fullest one. This uses your existing Pi Codex login and is off by default.
- In `cache_forensics` and `/supi-cache-forensics`, `breakdown` now uses the same minimum hit-rate drop as `hotspots`. Cache resets and model switches without a measurable drop no longer inflate cause totals ([#719](https://github.com/mrclrchtr/supi/issues/719)).

### Skills & Pi

- The `grilling` skill now asks the agent to verify every fact before concluding a design discussion.
- Updated Pi to 1.9.0.

## [20.1.0](https://github.com/mrclrchtr/supi/compare/v20.0.0...v20.1.0) (2026-12-08)

This release warns the agent early when local `main` overlaps its branch, stops LSP requests a server does not support, and fixes `web_fetch_md` returning only one section of long pages.

### Code Intelligence & LSP

* Hover, definition, references, and document-symbol requests go only to language servers that advertise them. A server without one, such as the Postgres Language Server without definitions, now gets a clear "does not advertise" result instead of a `Method not found` failure, and `code_health` lists these operations in `operationSupport` ([#783](https://github.com/mrclrchtr/supi/issues/783)).

### Web

* `web_fetch_md` no longer returns one section of a long page as the whole page: when the extracted article holds less than half the text of the page's `<main>` element, the whole main element is converted, and a notice names the characters kept ([#795](https://github.com/mrclrchtr/supi/issues/795)).
* The four web tool descriptions are shorter, saving about 100 tokens in every request.

### Extras

* In a repository with devkit 1.6.0 or newer, the agent learns before each prompt when local `main` has new commits that change files its branch also changes, and is asked to rebase now instead of hitting conflicts at `devkit land` ([#794](https://github.com/mrclrchtr/supi/issues/794)).

### Skills

* The skills catalog follows mattpocock/skills b2fb4415: `code-review` also reviews uncommitted and untracked files, and `implement` commits before the review and commits fixes on top.

### Maintenance

* Updated development tooling (devkit, its hook baseline, mise, hk).

## [20.0.0](https://github.com/mrclrchtr/supi/compare/v19.0.0...v20.0.0) (2026-12-07)

This release applies SuPi project settings only in trusted projects, adds a `full` Agent Run profile and shared-worktree writers, gives the Plan Critic the conversation, replaces `review_output` and `/supi-review`, and switches the SQL route to the Postgres Language Server.

### ⚠ BREAKING CHANGES

* **Project trust:** in a project that Pi trusts only by default (no Pi resources such as `.pi/settings.json` and no saved `/trust` decision), SuPi ignores project values that need trust: `lsp` and `code-intelligence` settings, `agent.bootstrapCommand` and `agent.maxConcurrentRuns`, `plan-critique` settings, project Agent Profiles, `consulting.additionalDirectories`, review settings other than the display keys, `web.firecrawlEnabled`, Debug agent access and persistence, skills Model Invocation, capability profiles, the Prompt Improver and Prompt Suggestions models, and Insights limits. Your global values apply instead, Pi warns once per session, and `/supi-settings` marks the ignored project values. Tool switches in an untrusted project can only turn a tool off. **Migration:** run `/trust` once in your own repository, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753), [#748](https://github.com/mrclrchtr/supi/issues/748)).
* **review:** `/supi-review` and its Planner are removed, together with the `review.plannerModel` and `review.plannerThinkingLevel` settings. Review reports no longer have a `Provenance` line. **Migration:** ask the agent for a review, or install the `code-review` skill (`npx skills add mrclrchtr/supi -a pi --skill code-review`); delete saved Planner values from the `review` config section.
* **review:** the `review_output` tool is removed. **Migration:** codemode scripts that called `tools.review_output` read the file named in the `review_run` or `agent_result` result with `tools.read` instead ([#766](https://github.com/mrclrchtr/supi/issues/766)).
* **lsp:** the SQL route runs the Postgres Language Server instead of `sql-language-server` and starts only in projects with a `postgres-language-server.jsonc`. **Migration:** for PostgreSQL, install `@postgres-language-server/cli` and run `postgres-language-server init`; to keep `sql-language-server`, set `lsp.servers.sql` to `{ "command": "sql-language-server", "args": ["up", "--method", "stdio"], "rootMarkers": [], "requireRootMarker": false }` ([#780](https://github.com/mrclrchtr/supi/issues/780)).
* **agent-runtime:** `RunBatchOwner.retainOutput()` is removed from `@mrclrchtr/supi-agent-runtime/api`. **Migration:** delete calls to it; callers must not delete spill files from `writeSpillFile()` ([#765](https://github.com/mrclrchtr/supi/issues/765)).

### Agents & Plan Critique

* New built-in Agent Run profile `full`, off by default: its runs get what your session loads for the working directory (your extensions, their tools and hooks, MCP, skills) instead of a fixed tool list, but not `ask_user` or the agent tools. Turn it on under **Agent → full** in `/supi-settings`. Custom profiles get the same with `"tools": "ambient"`. User-only SuPi extensions do not load in such runs, so a run no longer changes your session's agent profile list or Debug events.
* `agent_run` accepts `new.sharedWorktree: true`, so a writer runs in your current worktree in the background beside other tasks, for example when it needs a running dev server or uncommitted files. `agent_list` marks such writer conversations and names each conversation's working directory relative to yours.
* Runs wait up to 15 seconds for extensions that register tools at startup, so they get tools such as `consulting_run` like your session; `/agents` shows the tools a run actually has.
* A task report over 16,000 bytes is cut at a line boundary; the full report goes to a private temporary file, and the result names the file and the `read` offset to continue at ([#763](https://github.com/mrclrchtr/supi/issues/763)). These files stay readable after the session ends ([#765](https://github.com/mrclrchtr/supi/issues/765)).
* The Plan Critic sees the conversation that led to the plan, including your `ask_user` answers and the questions of a form you canceled to start the critique, but no thinking or tool output. It decides from the conversation what to check instead of following prescribed review rules, no longer loads `AGENTS.md`/`CLAUDE.md` (name a skill in `plan-critique.skills` for project standards), and the loader shows its live transcript. The frame around the critique is shorter and no longer forces a revision of a plan that holds.

### Review

* `review_run` and `agent_result` show a report up to Pi's tool output limit (50 KB or 2,000 lines) instead of 12,000 characters; a longer report spills to a private file named in the result, and reports no longer expire ([#766](https://github.com/mrclrchtr/supi/issues/766)).

### Code Intelligence & LSP

* Built-in language-server commands are also found in the project's `node_modules/.bin`, nearest first, before `PATH`. The new `lsp.servers.<language>.requireRootMarker` setting starts a route only inside a tree with one of its root markers ([#780](https://github.com/mrclrchtr/supi/issues/780)).
* The `supi-setup` skill proposes the Postgres Language Server for PostgreSQL projects and flags an outdated `lsp.servers.sql` override.

### Web

* `web_search` keeps its result under 12 KB, showing whole sources in provider order and saving the complete result to a file ([#744](https://github.com/mrclrchtr/supi/issues/744)). It accepts `maxResults` (1–20) and `domains` (up to 10 host names) to restrict sources.

### Tool output

* When `code_*`, web, or agent tools shorten their output, the notice names the line where the shown part ends, such as `Use read with offset=157 to continue.`, so the agent reads only the rest ([#771](https://github.com/mrclrchtr/supi/issues/771)).

### Debug

* The `session-analytics` skill exports conversations for retros: the `messages` kind writes user prompts, assistant text and thinking, and loaded skills, with `--match <regex>` to filter. When no export fits, it reads session files safely with `rg -l` and `jq` instead of forbidding direct reads ([#764](https://github.com/mrclrchtr/supi/issues/764)).

### Skills

* `code-review` stops when the fixed point already contains the branch's commits under other hashes and asks to rebase first ([#743](https://github.com/mrclrchtr/supi/issues/743)).
* `domain-modeling` numbers new ADRs across all contexts and follows a repository's own ADR conventions ([#759](https://github.com/mrclrchtr/supi/issues/759)).
* `tdd`, `diagnosing-bugs`, `codebase-design`, `improve-codebase-architecture`, and `pr` read the glossary and ADRs of each context a task touches in multi-context repositories ([#758](https://github.com/mrclrchtr/supi/issues/758)).

### Installer

* Each declaration appears once in `--dry-run` and the review, which pages with PgUp/PgDn and Home/End. Removal and scope-move warnings appear only when the plan contains a matching change, and a blocked scope names the next step.

### Documentation

* Every package README starts with its purpose, audience, and context cost (or public API for libraries), and the root README lists all packages in one catalog with install and setup needs first.

### Maintenance

* Pi upgraded to 1.8.0.
* Routine dependency updates (`cross-spawn` 8, `unpdf` 2.2.3, pnpm 12.25.1, GitHub Actions, lockfile maintenance).

## [19.0.0](https://github.com/mrclrchtr/supi/compare/v18.0.0...v19.0.0) (2026-12-03)

This release makes `ask_user` report unanswered questions plainly, shrinks the codemode annotations of three more tools, and names stalled language-server work in debug events.

### ⚠ BREAKING CHANGES

* **ask-user:** the `outcome` field (`"submitted" | "needs_discussion"`) is removed from `AskUserOutcome` and from the `ask_user` result `details`, and `AskUserOutcomeKind` is no longer exported from `@mrclrchtr/supi-ask-user/api`. **Migration:** read `responses[].answer.answered` instead; a form result is recognized by its `responses` array.

### Ask User

* An unanswered question no longer turns a submitted form into "needs discussion". The agent gets one line per question in form order, with `(unanswered)` for a question without an answer, and no interpretation; say what you want to discuss in a form, question, or option comment. The chat shows `Submitted · 1/2 answered` instead of `Needs discussion · 1/2 answered`, and the Plan Critic's `ask_user` results follow the same shape ([#738](https://github.com/mrclrchtr/supi/issues/738)).

### Codemode

* With codemode on, the `resolves to` line that Pi appends to a tool description in every request is shorter for `cache_forensics` (about 310 → 100 estimated tokens), `review_audit` (about 105 → 50), and `context_report` (about 135 → 90). Returned values are unchanged; only the output type that `describeTool()` shows is looser ([#727](https://github.com/mrclrchtr/supi/issues/727)).

### Code Intelligence & LSP

* With SuPi Debug enabled, readiness debug events name the work a language server reported: `readiness.progress-begin` carries the progress title, and a per-token readiness timeout repeats it, so a stalled JDT LS Maven import reads as "Importing Maven project(s)" instead of an anonymous timeout.

### Maintenance

* Routine dependency updates (`@types/node` 26.6.11, `vscode-jsonrpc` 10.0.2, `vscode-languageserver-protocol` 3.18.7).

## [18.0.0](https://github.com/mrclrchtr/supi/compare/v17.0.0...v18.0.0) (2026-12-03)

This release cuts what SuPi adds to every request, makes `context_report` attribute tokens to what the last request actually sent, lets the Plan Critic continue on a revised plan, and adds a Review Indicator to the footer.

### ⚠ BREAKING CHANGES

* **code-intelligence:** The structured `code_health` result has a smaller `refresh` shape: it is always `{ kind, reason?, attempt }`, where `kind` is `attempted`, `not-requested`, or `not-attempted`, and `attempt` holds this call's attempt or the last retained one. **Migration:** Read `refresh.attempt` instead of `refresh` for a refresh that ran (`refresh.kind === "completed"` becomes `refresh.attempt?.kind === "completed"`), and `refresh.attempt` instead of `refresh.lastAttempt` ([#721](https://github.com/mrclrchtr/supi/issues/721)).
* **context:** `context_report` full mode attributes what the last request sent and counts each category once. **Migration:** In scripts that read the full result, replace `systemPromptBreakdown`, `toolDefinitions`, and `scaled` with `promptSections`, `toolDeclarations`, and `calibrationFactor` plus `categories.unattributed`, and rename `categories.other` to `categories.otherMessages`. Run `/supi-context` again to replace reports saved by earlier versions ([#723](https://github.com/mrclrchtr/supi/issues/723)).
* **debug:** The `cache_forensics` tool is off by default, saving about 500 tokens per request. **Migration:** To keep it, enable **Cache Forensics Tool** under **Cache Forensics** in `/supi-settings`, or set `"cache": { "agentToolEnabled": true }` in the SuPi config. `/supi-cache-forensics` is unchanged.

### Code Intelligence & LSP

* The first-turn Workspace Overview is a short topology map, about 370 instead of 1,100 estimated tokens in the SuPi repository. It no longer lists root files, file extensions, or declared project descriptions, lists workspace members named after their directory once, and counts nested declarations such as test fixtures in one line. `code_orientation` without a focus still shows the details ([#722](https://github.com/mrclrchtr/supi/issues/722), [#729](https://github.com/mrclrchtr/supi/issues/729)).
* The codemode declarations of `code_orientation` and `code_health`, which `searchTools()` and `describeTool()` return in full, shrink from about 13,800 to 3,900 and from 4,800 to 1,800 estimated tokens; returned values and text output are unchanged apart from the `code_health` `refresh` shape above ([#721](https://github.com/mrclrchtr/supi/issues/721), [#731](https://github.com/mrclrchtr/supi/issues/731)).
* The accepted `symbolKind` values appear once in the system prompt instead of in three tool schemas, saving about 200 tokens per request; an invalid value gets an error that lists them.
* `code_health` with `refresh: true` and diagnostic recovery after a language server crash no longer report a file as unconfirmed when the server requests a diagnostic refresh during the pass; the pass pulls the file again within its time limit. With SuPi Debug enabled, `diagnostics.refresh-repeat` and `diagnostics.timing` events (`pull: "superseded"`) show these repeats ([#650](https://github.com/mrclrchtr/supi/issues/650)).

### Context

* `context_report` full mode lists each prompt section with its per-tool, per-skill, and per-file parts, and each tool declaration as sent, including codemode's additions. Estimates are calibrated against the measured input of the latest request instead of scaled after double-counting the system prompt.
* Each SuPi prompt section, rule, tool-list entry, and tool names its owner package, and each tool declaration reports which SuPi setting activated it and from which scope ([#733](https://github.com/mrclrchtr/supi/issues/733), [#735](https://github.com/mrclrchtr/supi/issues/735)).
* `/supi-context` aligns, labels, and explains its tables, shows owners instead of install sources, and marks sources as `local:..` or `auto-discovered`.

### Agents & Review

* `/supi-plan-critique` continues the earlier Plan Critic on a revised plan, so it keeps its earlier check and your answers; `/supi-plan-critique fresh` starts a new one. The Plan Critic's system prompt is much shorter, and it no longer receives the questions of an `ask_user` form you canceled to start the critique ([#659](https://github.com/mrclrchtr/supi/issues/659)).
* `agent_run` names its built-in profiles' roles: `explore` for local repository lookups, `general` for implementation, shell investigation, and external research. `general` runs get research rules: cite sources, use `gh` for GitHub, mark unverified claims, and end with open gaps.
* A Review Indicator in the footer shows running Reviews with their finished tasks, Background Reviews ready for `agent_result`, or the verdict counts of the latest Review, and survives reload, resume, and `/tree`. Turn it off with **Review → Footer indicator**.
* A `review_run` change task with an empty diff names the compared range and explains how to review work from another Git worktree.
* The `agent_run`, `agent_result`, `agent_cancel`, `agent_list`, and `review_run` descriptions are shorter and use plain words instead of SuPi glossary terms; `agent_run` alone is about 100 tokens shorter ([#728](https://github.com/mrclrchtr/supi/issues/728)).

### Settings

* Closing `/supi-settings` after changing a setting that applies only after `/reload` asks once whether to reload Pi; the screen shows `Reload pending` until then. This covers Agent Profiles, LSP **Disabled Servers** and **Automatic Exclusions**, and skill loading.
* Turning `context_report` or `web_search` on or off in `/supi-settings` takes effect in the running session without `/reload`.
* The `supi-setup` skill proposes excluding test fixtures that declare their own projects.

### Prompt guidelines

* Several tool guidelines no longer repeat their descriptions or schemas (`ask_user`, `consulting_run`, `code_inspect`), the `bash` timeout rule is shorter, and `web_search` names when to search the web while `web_docs_search` takes docs of one specific library or tool.

### Skills

* The `claude-md-improver` and `claude-md-revision` skills match the topology-only Workspace Overview: they flag name/path tables as overlap but keep a short package-purpose list ([#732](https://github.com/mrclrchtr/supi/issues/732)).

### Dependencies

* Updated routine dependencies.

## [17.0.0](https://github.com/mrclrchtr/supi/compare/v16.1.0...v17.0.0) (2026-12-02)

This release lets the Consulting agent work in your workspace on the new `gemini-4-hydrogen` models, ships `/supi-plan-critique`, and adds a Landing Status to the footer.

### ⚠ BREAKING CHANGES

* **consulting:** The Consulting agent can now run commands and change files in the selected workspace and in configured additional directories. **Migration:** Expose the workspace (`workspace: true`) and configure additional directories only for Consultations you trust to change them, and commit or stash work you want to keep. Existing Conversation Handles are rejected; start a new Consultation.
* **consulting:** `consulting.additionalReadOnlyDirectories` is ignored (Pi warns while it remains). **Migration:** Add each directory the Consulting agent may read and change to `consulting.additionalDirectories` (**Additional directories** in `/supi-settings`), then remove the old key.

### Consulting

* Consulting offers the Antigravity `gemini-4-hydrogen-low`, `-medium`, `-high`, and `-xhigh` models instead of the retired `gemini-3.8-flash-*` and `gemini-3.1-pro-high` models; the `model` parameter says what each level is for.
* `consulting_run` appears in the default system prompt's tool list and rules and names concrete triggers: before a non-trivial plan or hard-to-reverse design decision, after two failed attempts, and before declaring a larger task done. It also states that a Consultation is slow and costly. Expect agents to consult on their own more often ([#592](https://github.com/mrclrchtr/supi/issues/592)).
* Command writes stay inside the selected directories and the temporary directory; `consulting_run` declares `destructiveHint: true` for permission extensions.
* Pages fetched with `curl` or `wget` count as web use and observed sources.
* Clearer failures: an action that needed approval reports `approval-required`, failure details count started tool calls by operation, and long workspace Consultations no longer fail with `event-limit` after about 500 stream events (the cap is now 4,096).
* Files in additional directories no longer trigger false workspace-use warnings.

### Agents & Review

* New `/supi-plan-critique` command: after an agent proposes a plan, an independent Plan Critic checks it against the code and its sources, asks you about open questions and trade-offs through the `ask_user` form, and sends the agent your binding decisions to revise the plan. Configure its model, thinking level, codemode, and skills in `/supi-settings` under **Agent → Plan Critique** ([#652](https://github.com/mrclrchtr/supi/issues/652)).
* `bash` calls in Delegated runs and Reviewer Sessions without `timeout` end after the default bash timeout (600 seconds), so a hung command no longer blocks the run.
* With SuPi Debug enabled, each Agent Run turn records its complete system prompt as an `agent-run-prompt` Debug event.

### Extras

* The footer can show the Landing Status of a branch other than `main`, such as `✓main` or `→main ⇡3 ⇣17`. Turn it on under `/supi-settings` → **Footer** → **Landing status**.
* The `bash` rules in the system prompt name the default timeout, and SuPi Debug records `bash-timeout` and `bash-timeout-retry` events.
* `Alt+C` and the `/supi-stash` copy action copy through Pi's clipboard, so copies reach your local clipboard over SSH through OSC 52 and failures name their cause ([#706](https://github.com/mrclrchtr/supi/issues/706)).

### Setup & Installer

* The installer offers to remove the retired `supi-antigravity` package.
* The `supi-setup` skill checks Plan Critique skills and recent migrations, including the retired `supi-antigravity` package and the old `consulting.additionalReadOnlyDirectories` key.

### Code Intelligence & LSP

* The `workspace-files.reconcile` Debug event records its duration again.

### Dependencies

* Updated Node.js to v26.14.0, cross-spawn to v7.1.0 (security fix), and routine dependencies.

## [16.1.0](https://github.com/mrclrchtr/supi/compare/v16.0.0...v16.1.0) (2026-12-01)

This release adds `@mrclrchtr/supi-pi-patches` with measured prompt rules for Pi's built-in tools, brings deep Herdr integration to SuPi Extras, keeps the code tools in sync with files changed outside the write tools, and upgrades Pi to 1.7.0.

### Pi Patches

* New package `@mrclrchtr/supi-pi-patches`, now part of the installer's Recommended preset: prompt rules that correct recurring model mistakes with Pi's built-in tools, each measured in a tool-choice benchmark ([#705](https://github.com/mrclrchtr/supi/issues/705), [#711](https://github.com/mrclrchtr/supi/issues/711)).
* It takes over the `<shell>` system prompt section from `supi-agent` and `supi-review`: with `bash` active, the model learns whether `sed` is GNU or BSD sed. Install the package to keep the section in the main session (`pi install npm:@mrclrchtr/supi-pi-patches`); Agent Runs and Reviewer Sessions get it without it.
* With `bash` active, three usage hints: no leading `cd` into the working directory, `jq` instead of `head`/`tail` for single-line JSON, and `--hidden` for `rg`.
* Results of direct `bash` calls keep at most 2000 characters per line; a longer line is cut and marked with a note on how to print a part of it.
* With `codemode` active and credentials for `openrouter/~typesafe/jev-latest`, the `codemode` description recommends Jev for classifying many texts, with a short `<jev_classification>` reference. Pi's own `codemode` rule stays.
* When another extension forces the whole system prompt and the `<shell>` section is lost, a warning debug event makes that visible through the `debug` tool ([#704](https://github.com/mrclrchtr/supi/issues/704)).

### Herdr & Extras

* Inside a Herdr TUI pane, the tab is named after the working directory and, once the session has a name, after the session; your own tab labels are never changed. Waiting dialogs mark the pane `blocked`, and the tab title no longer duplicates Herdr's status with spinners, icons, or the bell ([#699](https://github.com/mrclrchtr/supi/issues/699)).
* Pi reports the Herdr sidebar tokens `$model`, `$thinking`, `$ctx`, and `$cost`, which Herdr's sidebar rules can show and color.
* Agent Runs still working after Pi's turn ends show in the Herdr pane state, for example `idle · 2 agent runs`. Screens you open yourself, such as `/agents`, `/supi-settings`, and progress loaders, no longer mark the pane `blocked`.
* In the Herdr desktop app, the tab title also stays plain, and a Pi started there no longer renames the Herdr TUI tab it came from ([#701](https://github.com/mrclrchtr/supi/issues/701)).
* In fullscreen mode, closed code blocks in the chat get a `⋯` Block Menu on their opening fence line to copy the block without fences. Turn it off under `/supi-settings` → **Block Menu**.
* Only the TUI rings the terminal bell when a run finishes; `pi -p`, RPC, and JSON clients no longer get a BEL byte ([#700](https://github.com/mrclrchtr/supi/issues/700)).

### Code Intelligence

* The code tools now see source files changed, created, or deleted outside `write`, `edit`, and `code_refactor_apply`, for example by `sed -i` in `bash` or by an editor. Before, diagnostics and references could stay stale with TypeScript 7 on Linux and with pyright, even after `code_health` with `refresh: true` ([#712](https://github.com/mrclrchtr/supi/issues/712)).
* After such changes, `code_health` without `refresh` first re-collects diagnostics of open files instead of listing every file as unconfirmed.
* The Gradle consent prompt reports itself as a permission request, so terminals with program status (OSC 7501) show Pi as waiting for an approval.

### Ask User & Prompts

* `ask_user` text answers and comments paste from the clipboard with `Ctrl+V` like Pi's prompt: screenshots as temporary image paths, copied files as paths, other content as text.
* The `/supi-improve` proposal review reports Pi as waiting for your answer in terminals with program status.
* After accepting a prompt suggestion, deleting all editor text brings the suggestion back as ghost text.

### Skills

* The `implement-spec` skill in the SuPi skill catalog is patched for Pi: implementers run through `agent_run` in their own worktrees, tickets that span layers are cut into one-layer packages and reviewed per ticket, and implementer assumptions are presented with `ask_user` at merge time ([#708](https://github.com/mrclrchtr/supi/issues/708)).

### Dependencies

* Upgrade Pi to 1.7.0. The `supi-debug` docs now point to Pi's `notices.cacheMisses` setting, which replaced `showCacheMissNotices`.
* Routine dependency and tooling updates.

## [16.0.0](https://github.com/mrclrchtr/supi/compare/v15.0.0...v16.0.0) (2026-11-25)

This release lets `agent_run` writers run in parallel and in the background in their own worktrees, gives Reviewers the repository's instruction files, and asks retrospectives why Code Intelligence and `codemode` were or were not used.

### ⚠ BREAKING CHANGES

* **Review:** `review_run` tasks no longer accept `criteriaSources`. Migration: move each entry into the task's `instructions`, naming the source and quoting the rules that apply ([#668](https://github.com/mrclrchtr/supi/issues/668)).
* **Review:** `/supi-review-cleanup` is removed. Migration: run `/supi-agent-cleanup` instead, and update scripts or notes that name the old command ([#677](https://github.com/mrclrchtr/supi/issues/677)).

### Agents & Review

* Parallel writers: an `agent_run` task with a mutation-capable profile such as `general` that runs in its own linked worktree (`new.cwd`) now leases that worktree and runs like a read-only task, next to other tasks in one batch and in the background by default in TUI and RPC. Writers in the parent's or the main worktree keep the single-task foreground rule. A batch is rejected before it starts when two writers target one worktree or another session holds it; a start blocked only by tasks finishing their retrospective waits up to 60 seconds ([#672](https://github.com/mrclrchtr/supi/issues/672), [#678](https://github.com/mrclrchtr/supi/issues/678)).
* `agent_run` can create the worktree for a writer: `new.worktree: { base?, branch? }` creates a linked worktree on a new branch (default `supi/<task id>-<suffix>`) and keeps it after the run. The new **Worktree bootstrap command** setting (`agent.bootstrapCommand`) runs a command such as `pnpm install` in each created worktree first ([#681](https://github.com/mrclrchtr/supi/issues/681)).
* `/supi-agent-cleanup`, shared by the Agent and Review extensions, lists SuPi-marked worktrees with their owner status. For worktrees whose owner has exited, it removes disposable workspaces, including Review Workspaces, and only unlocks worktrees it did not create ([#677](https://github.com/mrclrchtr/supi/issues/677)).
* Reviewer Packets now carry the repository's instruction files: the root `CLAUDE.md` or `AGENTS.md` in full, and the nearest instruction file above each changed or `paths` entry as an indexed reference that Reviewers read before judging code there. A root instruction file above 100,000 bytes fails the Review before it starts ([#668](https://github.com/mrclrchtr/supi/issues/668)).

### Debug & Retrospectives

* Agent Run, Reviewer Run, and `/supi-tooling-retro` retrospectives end with a Tool Selection answer that says, per moment, why a Code Intelligence (`code_*`) or `codemode` tool was or was not used, with fixed reason codes. `gather-retrospectives` parses and counts these codes ([#687](https://github.com/mrclrchtr/supi/issues/687)).

### Code Intelligence

* `code_orientation` with a directory focus shows instruction files in full instead of cutting them after 200 lines. All instruction files of one result share Pi's tool output limit, most specific file first; a cut file names the offset to read the remainder ([#690](https://github.com/mrclrchtr/supi/issues/690)).

### Insights & Prompts

* `/supi-insights`, `/supi-improve`, and prompt suggestions send one-shot model requests. With `claude-code` models, no idle `claude` process (about 235 MB) remains after each request ([#692](https://github.com/mrclrchtr/supi/issues/692)).

### Dependencies

* Routine dependency and tooling updates.

## [15.0.0](https://github.com/mrclrchtr/supi/compare/v14.3.0...v15.0.0) (2026-11-24)

This release runs `review_run` in the background by default, makes Reviewer and Agent Runs more robust and cache-friendly, and stops spinners from flooding RPC clients.

### ⚠ BREAKING CHANGES

* **Review:** in TUI and RPC, `review_run` returns a Background Review handle instead of the report. Migration: collect the report with `agent_result` after the Completion Notice, or pass `mode: "foreground"` to keep waiting for the report in the call ([#646](https://github.com/mrclrchtr/supi/issues/646)).
* **Prompt Improver:** standalone `@mrclrchtr/supi-prompt-improver` installs no longer provide the `ask_user` tool; `/supi-improve` keeps its clarification form. Migration: install the tool separately with `pi install npm:@mrclrchtr/supi-ask-user` ([#665](https://github.com/mrclrchtr/supi/issues/665)).

### Agents & Review

* Background Reviews: `review_run` returns once the Review Target is frozen, so the Agent and the user can continue. One Completion Notice arrives when every Review Task is finished; `agent_result` collects the report, its Post-Review Policy, and Reviewer Usage, even before completion. `agent_cancel`, an abort, or loss of ownership stops a running Review, and the status line shows active Background Reviews. Print and JSON modes keep waiting and reject `mode: "background"`; `/supi-review` is unchanged ([#642](https://github.com/mrclrchtr/supi/issues/642), [#643](https://github.com/mrclrchtr/supi/issues/643), [#644](https://github.com/mrclrchtr/supi/issues/644), [#645](https://github.com/mrclrchtr/supi/issues/645), [#646](https://github.com/mrclrchtr/supi/issues/646)).
* The **Agent tools** setting also turns `agent_result` and `agent_cancel` off, unless the Agent extension still needs them.
* Reviewer sessions retry transient provider failures, such as rate limits or overload, and compact their context instead of failing when it outgrows the model's context window.
* Reviewers now see the usage rules of their tools, such as when to use `code_resolve` instead of `rg`, which the Reviewer Protocol prompt previously dropped ([#667](https://github.com/mrclrchtr/supi/issues/667)).
* Reviewer replays (`review.auditEnabled`) record the system prompts the Reviewer actually received in `trace.systemPrompts`.
* Agent Run and Reviewer retrospectives keep the run's tools declared and block calls instead of removing them, so models without mid-conversation system messages, such as DeepSeek, read the run from the prompt cache.
* `/agents` widens the run name column to fit the longest name (24–64 columns), so long run names are no longer cut after about 30 characters.

### Debug & Retrospectives

* With **Debug → Enabled**, each context compaction of an Agent or Reviewer Run records an `agent-run-compaction` event with the reason and the context size before and after.
* Each Background Run Completion Notice is recorded as a Debug event, `sent` or `skipped` because its result was already collected.
* Failed retrospectives record why they failed (`failureReason`: `tool-call`, `request-limit`, `prompt-rejected`, `provider-error`, or `no-response`). `gather-retrospectives` carries the reason into its evidence and `--export` lines and counts failed reports per reason (`byFailureReason`).

### Footer & Status

* In RPC, status and tab title spinners (Review, Consulting, tab title) no longer send a record about every 80 ms; they show a static `⠋` and update only when their text changes. The TUI animation is unchanged ([#663](https://github.com/mrclrchtr/supi/issues/663)).
* Finished Reviews and prompt suggestion runs remove their status entry instead of leaving an empty footer line ([#663](https://github.com/mrclrchtr/supi/issues/663)).
* When a session ends, the restored tab title keeps the session name, for example `π - my-feature - repo` instead of `π - repo`.

### Code Intelligence & LSP

* File diagnostics report a caller's time limit as an interruption instead of an unavailable file when the deadline fires, so diagnostic checks no longer report a broken file after a timeout ([#660](https://github.com/mrclrchtr/supi/issues/660)).

### Dependencies

* Routine tooling updates, including hk 2.14.0 and mise 2026.11.13.

## [14.3.0](https://github.com/mrclrchtr/supi/compare/v14.2.0...v14.3.0) (2026-11-23)

This release adds Session Issues to the footer and makes gathered retrospectives easier to act on: reports are attributed to projects and sessions, and Agent and Reviewer Runs record the tools they had.

### Footer

* The footer path line shows the GitHub issues and pull requests named in the first user message after the session name, for example `• #12 acme/app#5`, linked to GitHub in terminals that support hyperlinks. A bare `#12` resolves against a GitHub `origin` remote. Turn it off under `/supi-settings` → **Footer** → **Issue link**.

### Debug & Retrospectives

* `gather-retrospectives` attributes each report to a project (the main working tree of its Git repository, so sibling worktrees count as one) and to its session. The summary lists reports per project, and `--export` lines carry `project` and `session`.
* The `gather-retrospectives` summary ranks themes by report count, gives each as a share with its session count and project, reports a proposal only when the cited report states one, and separates prompt-asked questions from measured effort. It details at most seven themes and names the rest instead of silently dropping them.

### Agents & Review

* Agent Run and Reviewer Run retrospectives record the tools the run started with (`metrics.availableTools`), so a tool the task did not use can be told apart from one it did not have. The retrospective prompt (revision 3) asks about Code Intelligence only for a faulty `code_*` result or a symbol question answered with another tool.

### Dependencies

* Routine dependency updates, including `@upstash/context7-sdk` 0.7.1.

## [14.2.0](https://github.com/mrclrchtr/supi/compare/v14.1.0...v14.2.0) (2026-11-23)

This release gives Reviewers and Agent Runs better footing — the full diff as a file, project instructions for explorers, and the right `sed` syntax — and adds measured task metrics and a sharper `/supi-tooling-retro`.

### Agents & Review

* Change reviews get the complete target change as `target.diff` beside the Review Workspace. The Reviewer Packet names it and shows the diff line where each changed path starts, so large diffs are no longer cut to their last 50 KB. The packet also states whether the configured Dependency Bootstrap ran.
* The `explore` profile now loads project instruction files (AGENTS.md or CLAUDE.md) by default; global instruction files stay excluded. Set the profile's **Instructions** row in `/supi-settings` to `none` to restore the old behavior.
* Sessions with `bash`, including Agent Runs and Reviewers, learn up front whether `sed` is GNU or BSD through a `<shell>` system prompt section, replacing the hint that appeared only after a BSD `sed` error.
* Agent Run and Reviewer Run retrospectives now record task metrics: wall-clock duration, turns, tool executions and errors, executions per tool, and task-only Usage.

### Debug

* `/supi-tooling-retro` asks whether to run on a side branch (previous behavior, preselected) or on the main path as a normal turn, so the report stays in context for follow-up prompts.
* `/supi-tooling-retro` also looks for slow navigation, unreachable information, and instructions that changed nothing; each category is reported only when its trigger occurred, and proposals prefer deterministic checks or tool changes over new guidance text.
* `gather-retrospectives` carries the new task metrics and the run label into its evidence file and `--export` lines.

### Maintenance

* Dependency updates, including `unpdf` 2.2.1 and Node 24.22.3.
* README screenshots refreshed, with GIF walkthroughs recorded through vhs.

## [14.1.0](https://github.com/mrclrchtr/supi/compare/v14.0.0...v14.1.0) (2026-11-21)

This release makes Code Intelligence results more self-contained, with source lines in `code_graph`, larger default result limits, shorter handles, and sharper tool guidelines. It also improves prompt suggestions, `web_fetch_md` robustness, Review packets, and retrospective gathering.

### Code Intelligence & LSP

* `code_graph` shows the source line of each reference and implementation site, so a result shows how a symbol is used without a follow-up `read`.
* `code_graph` and `code_find` show up to 50 results by default instead of 8, and `code_resolve` file outlines show up to 50 declarations instead of 10, top-level declarations first. `maxResults` still overrides the default.
* Target handles are 12 decimal digits (`676397776155`) instead of `tg-` plus 28 hex characters, which takes about a quarter of the tokens. Handles from earlier sessions are not found; resolve the target again.
* File outlines list TypeScript type aliases and `get`/`set` accessors once instead of twice.
* The code tools accept a nested argument that a model sent as a JSON string, such as `target: "{\"symbol\":{…}}"`, instead of failing validation.
* The code tool guidelines name the action that calls for each tool: `code_graph` before changing an exported symbol and once per symbol for several symbols, `code_refactor_plan` for renames, `code_resolve` for one declaration, and `code_find` with AST kind `definition` for name fragments.

### Prompt Suggestions

* Suggestions are shorter, read like a message you would type, follow the assistant's language, and answer yes/no questions directly instead of echoing them.
* `@name` text in the assistant's message, such as `@mixin`, no longer makes suggestions answer in the assistant's voice.

### Web

* `web_fetch_md` flags empty or JavaScript-rendered pages with a notice that suggests `fetchMode: "firecrawl"`, decodes pages with their declared charset, and writes minified JSON one member per line.

### Agents & Review

* The `review_run` Reviewer Packet lists up to 200 changed paths and names the Git command for the rest; `review_run` warns when `from` is not an ancestor of the reviewed state, such as a base branch tip instead of the merge base.
* Reviewers keep separate findings under a length limit, and the `explore` prompt says that a length limit covers the prose while sources go into one list after it.
* Agent Runs and Reviewer Sessions use the bundled Code Intelligence 14.1.0.

### Debug

* `gather-retrospectives` accepts `--workspace` more than once to collect sibling Git worktrees into one snapshot, reads answers under headings every report shares, and reports themes with exact counts and readable citations.

### Dependencies

* Routine dependency updates, including `jsdom`, `fast-xml-parser`, and `unpdf`.

## [14.0.0](https://github.com/mrclrchtr/supi/compare/v13.0.0...v14.0.0) (2026-11-19)

This release makes TypeScript symbol lookups complete across multi-project workspaces, gives delegated agents a read-only `git` tool and better prompts, lets `web_fetch_md` read PDFs and images, and reorganizes the footer.

### ⚠ BREAKING CHANGES

* **Debug:** `/supi-tooling-retro` is now an extension command instead of a prompt template, so a prompt-template override named `supi-tooling-retro.md` no longer applies. **Migration:** rename the override, for example to `my-tooling-retro.md`, and invoke it as `/my-tooling-retro` (its reports are not stored as Debug events).

### Code Intelligence & LSP

* Symbol queries on multi-project TypeScript workspaces no longer report a partial candidate list as complete: every project root (up to 96) is loaded first. Loading starts in the background after startup and shows as `loading projects` in the LSP footer, `code_health`, and `/supi-ci-status` ([#615](https://github.com/mrclrchtr/supi/issues/615), [#618](https://github.com/mrclrchtr/supi/issues/618)).
* `code_graph` references no longer miss a project whose first file is one it excludes, such as a test fixture ([#616](https://github.com/mrclrchtr/supi/issues/616)).
* Symbol targets select the only exact-name match instead of listing partial-name matches as candidates; re-export bindings no longer count as a second declaration, and candidate lists contain only declarations of the queried name.
* A TypeScript symbol result cut at the native server's 256-row limit is reported as provider-limited, and the only exact-name declaration in such a result is still selected ([#617](https://github.com/mrclrchtr/supi/issues/617), [#622](https://github.com/mrclrchtr/supi/issues/622)).
* Parallel `code_*` calls that open many new files no longer fail with `No routed LSP client could complete …`; a full open queue is now named as the cause.
* Directory `code_orientation` in Agent Runs and Reviewer Sessions no longer repeats instruction files the session already has, and names the ones it skips ([#612](https://github.com/mrclrchtr/supi/issues/612)).
* Shorter notes for path-policy exclusions and incomplete results, with clearer reasons in `code_find`.
* LSP debug traces are leaner and more useful: batch operations report request timings on one summary event, a warm-up pass records one summary instead of ~90 events, and failed file opens are recorded ([#619](https://github.com/mrclrchtr/supi/issues/619)).

### Agents & Review

* The `explore` profile gets a read-only `git` tool (`diff`, `log`, `show`, `blame`, `status`, `rev-parse`, `ls-files`) that explains empty output and names rejected arguments. Custom profiles can add `git` to their tools.
* The `explore` and `general` system prompts are rewritten for delegated work, and runs with a package-owned or custom system prompt now receive their tools' usage rules.
* `agent_run` guides the calling agent toward better task briefs, and `review_run` asks for the applicable criteria in each criteria-source summary.
* Each agent profile has an **Instructions** row in `/supi-settings` to choose which instruction files (`none`, `project`, `global`, `global+project`) a delegated run loads.
* Agent Run transcripts list only system prompts actually sent with a model request ([#611](https://github.com/mrclrchtr/supi/issues/611)); run summaries show Git format arguments unquoted.

### Web

* `web_fetch_md` reads PDFs as Markdown (one section per page) and saves images to a temporary file for the `read` tool; other binary content fails instead of returning bytes.
* `web_fetch_md` returns SVG, RSS, Atom, and other XML as fenced source text, and labels fenced text by content type before URL extension.
* SuPi warns at session start when Web Search is enabled but bx has no Brave API key, and `web_search` names the missing key when bx fails.

### Footer & UI

* The footer is organized into a workspace line (path, Git, LSP status) and a session line (metrics, model with status icons), with one ` · ` separator and a consistent Nerd Font icon set. The LSP status is shorter (`λ 3✓ 1⟳ ◫43`), colored by severity, and also appears in Pi's built-in footer.
* `/supi-insights` and `/supi-review-cleanup` results now render a summary instead of raw `[customType]` messages.
* Prompt suggestions are cleared after session-tree navigation and are no longer requested for abandoned side runs such as `/supi-tooling-retro` ([#623](https://github.com/mrclrchtr/supi/issues/623)).
* The installer matrix shows pending changes as `[+]`/`[-]` with a count, highlights the focused cell, tags recommended and beta packages, and marks kept obsolete declarations for removal.

### Debug & Skills

* `/supi-tooling-retro` runs on a side branch and, with persisted Debug capture, stores each completed report as a Debug event that `gather-retrospectives` collects ([#608](https://github.com/mrclrchtr/supi/issues/608)).
* The live Debug buffer keeps `info`/`warning`/`error` events longer and evicts the most frequent source and category first.
* `gather-retrospectives` is now user-invoked only.
* The `pi-tui-design` skill is published in the skills.sh catalog in a separate developer group; the code-review skill no longer imposes a word limit on briefs.

### Dependencies

* Routine updates, including pnpm 12.20, Biome 2.6.7, the Context7 SDK 0.7 (any library-search 404 is now an empty result), unpdf 2, and the SQL Tree-sitter grammar.

## [13.0.0](https://github.com/mrclrchtr/supi/compare/v12.0.0...v13.0.0) (2026-11-16)

SuPi 13.0.0 retires three small packages into existing ones, makes `code_health` honest about what it actually checked, adds the `tui_render` and `session-analytics` debugging aids, and compacts codemode, agent, and footer rows in the TUI.

### ⚠ BREAKING CHANGES

* `@mrclrchtr/supi-cache`, `@mrclrchtr/supi-bash-timeout`, and `@mrclrchtr/supi-claude-md` are retired. Cache history, `cache_forensics`, and the Cache Forensics settings now ship with `@mrclrchtr/supi-debug`; the default bash timeout ships with `@mrclrchtr/supi-extras`; the `claude-md-improver` and `claude-md-revision` skills move to the root skills catalog. Migration: run `pi remove npm:<name>` for each retired package, install `@mrclrchtr/supi-debug` and `@mrclrchtr/supi-extras`, and install the skills with `npx skills add mrclrchtr/supi --skill claude-md-improver claude-md-revision`. The `cache` and `bash-timeout` config sections are unchanged. SuPi Debug and SuPi Extras warn once per Pi process while a retired package is still declared, with the exact `pi remove` command ([#596](https://github.com/mrclrchtr/supi/issues/596))
* **code-intelligence:** every `code_*` evidence list in structured details carries `completeness` (`complete`, `capped`, `partial`, or `unbounded`); `code_orientation` source lists and context definitions replace `collectedCount`/`omittedCount` with one `evidence` list. Migration: scripts read `completeness` instead of inferring it from a null `totalCount`, and read counts from `evidence`

### Code Intelligence & LSP

* `code_health` no longer reports a clean result when nothing was checked: zero checked files say so and suggest a `refresh: true` check, a clean result names the confirmed file count, and structured output adds `diagnostics.coverage` ([#465](https://github.com/mrclrchtr/supi/issues/465))
* `code_health` reports deleted tracked files reliably, even after a passive read or background refresh, and marks the observation `partial` until a refresh ([#602](https://github.com/mrclrchtr/supi/issues/602), [#606](https://github.com/mrclrchtr/supi/issues/606))
* Passive `code_health` snapshots stop confirming files that changed on disk outside Pi (bash, editor, git) and point to `refresh: true` ([#599](https://github.com/mrclrchtr/supi/issues/599))
* Workspace Overview and `code_orientation` list Maven projects from `pom.xml` and CMake projects from `CMakeLists.txt`, read statically without running Maven or CMake ([#534](https://github.com/mrclrchtr/supi/issues/534), [#535](https://github.com/mrclrchtr/supi/issues/535))
* `code_graph`, `code_resolve`, and `code_orientation` report ambiguous targets and symbol-kind mismatches the same way, with handle-first candidate rows and `details.status: "disambiguation"`
* Symbol name anchors use the text synchronized to the language server instead of the file on disk ([#594](https://github.com/mrclrchtr/supi/issues/594))
* `code_graph` no longer drops sections when a provider-limited list also excluded invalid locations; truncation wording is the same across markdown and TUI; the compact `code_health` line no longer shows zero coverage as a green count
* Startup is about 100 ms faster because the TypeScript compiler API loads on first use

### Debug & Insights

* New opt-in `tui_render` tool renders any stored tool result as the TUI shows it (collapsed or expanded, plain, ANSI, or theme-token markers) so agents can check rendering themselves. Enable **TUI Render Tool** in the Debug settings ([#604](https://github.com/mrclrchtr/supi/issues/604))
* New `/skill:session-analytics` exports tool calls (with failure filtering and the agent's next calls), tool availability, and debug-event sizes from past sessions as JSONL ([#601](https://github.com/mrclrchtr/supi/issues/601))
* Session files persist only `info`-level Debug events and above by default, which cuts session file growth sharply; set `persistLevel` to `debug` to keep everything ([#591](https://github.com/mrclrchtr/supi/issues/591))
* `gather-retrospectives` can export full reports as JSONL, adds a classifier-based theme-finding step, and explains why no last-gather marker was recorded

### Agents & Review

* `agent_run` can start a conversation in a sibling worktree of the same repository with `new: { profile, cwd }`; child and reviewer prompts name their working directory so providers no longer mislead them about it
* Background completion notices, `agent_result`, and live `agent_run` progress use compact one-line task rows with model, turns, tools, tokens, and cost; expand for details
* Reviews of working trees with many untracked files start much faster (205 files: 0.5 s instead of 4.8 s)
* After the first BSD `sed` script error on macOS, the session gets a one-line hint about `sed -i` suffixes, delimiters, and alternatives

### TUI & Extras

* The default bash timeout is now 600 seconds instead of 120, so test and check runs are no longer cut off
* The footer shows Git ahead/behind, file counts, and stashes, with Nerd Font, Unicode, or ASCII icons, and a grouped, colored stats line with a context bar; configure under `/supi-settings` → **Footer**
* Collapsed `codemode` rows are compact: script first line, nested calls with key arguments (repeats merged, hidden calls summarized by tool), status, and first output line; toggle under **Codemode View**

### Web, Tools & Installer

* `web_search` uses about half the source-text budget per search, so each search takes less context
* Tool schemas across SuPi are about 1,100 characters shorter per request, with unchanged call shapes
* Truncated tool outputs and snapshots go to one private per-user directory, `$TMPDIR/supi-<uid>/`, with identical content reusing one file, instead of a new temp directory per call ([#597](https://github.com/mrclrchtr/supi/issues/597))
* The installer shows copyable `npx skills add mrclrchtr/supi -a pi` commands and names replacements for obsolete packages; `supi-setup` knows the retired packages
* Consulting warns once when a configuration still contains the ignored `antigravity` section ([#466](https://github.com/mrclrchtr/supi/issues/466))

### Dependencies

* Published runtime dependencies are pinned to exact versions; routine updates include web-tree-sitter 0.27.2 and jsdom 31

## [12.0.0](https://github.com/mrclrchtr/supi/compare/v11.4.0...v12.0.0) (2026-11-13)

SuPi 12.0.0 reworks `code_refactor_plan` around per-operation scopes and command-captured code actions, aligns tool input names and shapes across packages, groups codemode tools into namespaces with audited permission annotations, and makes structural analysis faster and more accurate.

### ⚠ BREAKING CHANGES

* **code-intelligence:** `code_refactor_plan` takes only `operation`, and each operation carries its own scope: `rename_symbol: { target, newName }`, `code_action: { file, range, kind, title? }`, and `source_action: { file, kind, title? }`. `extract_function`, `extract_variable`, `update_imports`, and `delete_dead_code` are removed. Migration: move `target` into `rename_symbol`; replace `update_imports` with `source_action` kind `source.organizeImports`, `delete_dead_code` with `source.removeUnused` or `source.removeUnusedImports`, and extraction with `code_action` kind `refactor.extract` ([#583](https://github.com/mrclrchtr/supi/issues/583))
* **code-intelligence:** `code_find` takes one `search` selector instead of flat `query`, `mode`, and `kind`, and `scope` is renamed to `scopes`. Migration: `{ query, mode: "ast", kind, scope }` becomes `{ search: { ast: { kind, query } }, scopes }`; a semantic search is `{ search: { semantic: { query } } }`
* **code-intelligence:** `code_inspect` takes and returns `anchor` instead of `point`
* **web:** Web tool parameters are camelCase: `outputMode`, `fetchMode`, `absLinks`, and `timeoutMs` on `web_fetch_md`, `libraryName` on `web_docs_search`, and `libraryId` on `web_docs_fetch`
* **debug, cache, ask-user:** `debug`, `cache_forensics`, and `ask_user` reject unknown parameters instead of ignoring them; `debug.limit` and `cache_forensics.maxSessions` must be at least 1

### Code Intelligence & LSP

* `code_action` and `source_action` select server code actions by kind prefix and optional exact title, without a symbol anchor. Extraction now works where the server returns exact edits (gopls, rust-analyzer, jdtls); ambiguous matches list each candidate's kind and title ([#583](https://github.com/mrclrchtr/supi/issues/583))
* `code_refactor_plan` previews command-only code actions, such as kotlin-lsp extract variable and organize imports, and clangd tweaks. SuPi runs the selected command, captures and refuses the pushed edit so no file changes, and shows the edit's source in the plan ([#584](https://github.com/mrclrchtr/supi/issues/584))
* Ranges outside the file and files outside the workspace or the routed server's project root are rejected before the server is asked; cursor ranges are accepted
* Refactor previews merge fragmented same-line edits into one before/after entry, and concurrent-edit failures say "Retry after concurrent edits finish."
* `code_health` lists the `refactor*`/`source*` kinds each server advertises and states shared operation limits once instead of per operation
* `code_inspect` shortens large syntax-node text to a 12-line preview with a line-range pointer, instead of printing the whole file for an anchor on a blank line
* Kotlin locals and parameters can be targeted by anchor when kotlin-lsp lists no document symbol for them
* An explicit `code_health` refresh during crash recovery no longer cancels the replacement server
* C/C++ headers remapped through `code-intelligence.fileAssociations` now get the server's diagnostics for the mapped language

### Structural Analysis

* AST requests on large files are much faster: an 8,000-line TypeScript file's call-site extraction dropped from about 10 s to 0.3 s; parses also skip unused syntax-error walks
* Cancelling a structural request no longer restarts the Worker and discards cached parse trees
* JavaScript/TypeScript exports are more accurate: `export default "foo"`, every name in `export var a, b`, and `export import X = Y.Z` aliases
* Java, Kotlin, and Ruby call ranges cover only the callee, and Kotlin trailing-lambda calls are reported once
* Positions after a lone carriage return are correct again

### Tools & Codemode

* Codemode groups tools under `code`, `web`, `review`, `debug`, `context`, and `cache` namespaces, usable with `describeNamespace()` and `searchTools(query, { namespace })` ([#582](https://github.com/mrclrchtr/supi/issues/582))
* The `debug` and `code_inspect` schemas no longer send a stray `~optional` keyword to the provider
* Every SuPi tool, including Review child tools, declares audited `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` annotations for permission extensions ([#582](https://github.com/mrclrchtr/supi/issues/582))

### Agents

* `agent_result` shows live per-task status and activity while it waits

### Dependencies

* Update pnpm to v12.18.0

## [11.4.0](https://github.com/mrclrchtr/supi/compare/v11.3.0...v11.4.0) (2026-11-11)

SuPi 11.4.0 makes Code Intelligence results more complete and honest about their gaps, adds runtime provenance to Debug and retrospectives, and upgrades Pi to 1.5.1.

### Code Intelligence & LSP

* `code_resolve` file outlines list only a file's own declarations, with members indented below their class. Imports, `export … from` re-exports (so barrel files no longer look empty), and local declarations are counted under "Not listed"; decorated Python functions no longer appear twice. Large outlines use about a third fewer tokens.
* `code_orientation` with a directory focus shows the package's entry points and all direct files inline again, and no longer repeats an instruction file such as `CLAUDE.md` that the agent already read in full.
* A symbol query with no match now explains that only projects loaded by the language server are searched and points to structural search with `code_find`, a file target, or an anchor ([#576](https://github.com/mrclrchtr/supi/issues/576)).
* `code_graph` reports TypeScript references and implementations as incomplete, naming the unloaded projects, instead of silently missing matches from another `tsconfig.json`. Unexported top-level declarations stay complete, and tsserver implementations are flagged as single-project.
* TypeScript import types with type arguments, such as `import("typebox").Static<T>`, now parse completely, so AST results for their directories are no longer marked incomplete ([#577](https://github.com/mrclrchtr/supi/issues/577)).

### Debug & retrospectives

* With Debug capture enabled, each session records a `runtime-provenance` event with the SuPi version and, for Git checkouts, the commit and dirty state.
* The `gather-retrospectives` skill asks for the scope when it is open, filters reports with `--since-commit`, and collects only new reports with `--since-last`.
* Agent Run and Reviewer Run retrospectives also ask about incomplete, oversized, ambiguous, or failed `code_*` results and record a `promptRevision`.

### Prompts, Web & UI

* Prompt suggestions predict your next message, preferring commands, instead of continuing in the assistant's voice.
* Agents are steered toward the library documentation tools for library and framework questions; web search stays available for issues, release notes, and news.
* Ask User overlay forms report Pi as waiting for your answer on terminals that show program status.

### Dependencies

* Upgraded Pi to 1.5.1.
* Routine dependency updates, including `hk` 2.12.0 and `turndown` 7.2.5.

## [11.3.0](https://github.com/mrclrchtr/supi/compare/v11.2.0...v11.3.0) (2026-11-09)


### Features

* **agent,review,web:** provide session Web tools to child sessions ([7489d3a](https://github.com/mrclrchtr/supi/commit/7489d3a7819f3a367011169051a66227ca968219))
* **code-intelligence:** distribute graph references across files ([1a3297b](https://github.com/mrclrchtr/supi/commit/1a3297b91ac06e683aabd4648cf503920739af38))
* **commit:** report staged and unstaged line counts in inspection ([37c2e0d](https://github.com/mrclrchtr/supi/commit/37c2e0d3a78dea8a7667a304fadb832661ee2815))
* **packaging:** ship extension package changelogs ([4438e76](https://github.com/mrclrchtr/supi/commit/4438e76ba99ddd9c0de097771938e90abc553888))
* **settings:** add supi-setup configuration audit skill ([1fe5a84](https://github.com/mrclrchtr/supi/commit/1fe5a846188211807a57d0465bedb9fd42044f99))
* **web:** add opt-in Firecrawl retrieval ([17d2c77](https://github.com/mrclrchtr/supi/commit/17d2c77c5cd1be7c427ffe4d617ad50fedcfe917))


### Bug Fixes

* **code-intelligence:** align refresh and path explanations ([5eb57b5](https://github.com/mrclrchtr/supi/commit/5eb57b5a2ff9f270f4865edc9fd62263c9178c55))
* **code-intelligence:** clarify graph selection note ([aa8f2a5](https://github.com/mrclrchtr/supi/commit/aa8f2a55e43715428637732bea8e6d038dd45ada))
* **code-intelligence:** clarify health readiness and route labels ([5a7dc32](https://github.com/mrclrchtr/supi/commit/5a7dc328095b6ba1db9e66edd1b7a755cfa51507))
* **code-intelligence:** clarify inspector evidence and add health refresh ([3bedd23](https://github.com/mrclrchtr/supi/commit/3bedd2339ff20490b2b77d3df676fb42ab318834)), closes [#371](https://github.com/mrclrchtr/supi/issues/371)
* **code-intelligence:** clarify limits and canonicalize paths ([948516d](https://github.com/mrclrchtr/supi/commit/948516dd99bed85772155210f1eba6d6350fbf3a))
* **code-intelligence:** clarify shared target guidance ([ed61829](https://github.com/mrclrchtr/supi/commit/ed61829cff45c8b3e940b5828170652049c9b71c))
* **code-intelligence:** clear find partialReason for exclusion-only results ([cf0a882](https://github.com/mrclrchtr/supi/commit/cf0a882ae4d1c5ffeb1693c44a19ee5b1bbe4f01))
* **code-intelligence:** drop identity edits from refactor plans ([18be7fa](https://github.com/mrclrchtr/supi/commit/18be7faccac53f000d6d6f114816a92992378eef))
* **code-intelligence:** guide direct graph queries ([3389482](https://github.com/mrclrchtr/supi/commit/3389482d74155ef22242f6cb2a497af2ade03f84))
* **code-intelligence:** keep resolution metadata request-local ([cf5f87e](https://github.com/mrclrchtr/supi/commit/cf5f87e6eef7d70164be642ae67b4d29d017f941))
* **code-intelligence:** resolve unique symbols beside policy exclusions ([ede1252](https://github.com/mrclrchtr/supi/commit/ede1252bff6375b22aa63800ccb0a76080a3a60a))
* **code-intelligence:** surface exclusion notes in graph and find ([a94c84c](https://github.com/mrclrchtr/supi/commit/a94c84c80c70cec6d5f8c9a373bbf80a1dff2f57))
* **code-intelligence:** unify snap metadata and notes ([4e84660](https://github.com/mrclrchtr/supi/commit/4e846605c9be28e475213d18152bb7c3bb0ba786))
* **consulting:** enable explicit read-only Antigravity tools ([9a9abcb](https://github.com/mrclrchtr/supi/commit/9a9abcb52adff5e3efe5d40d1e285806da9ad5a4))
* **consulting:** keep tool-free follow-ups bound and ignore page caches ([1489b98](https://github.com/mrclrchtr/supi/commit/1489b9821dfa06af651be7a63e99485b9231dd78))
* **consulting:** retire incompatible handles without error events ([9307c3e](https://github.com/mrclrchtr/supi/commit/9307c3ef20c3c23f84c96037c107b6800f78a579))
* **debug:** surface actionable tooling retrospective hypotheses ([615b710](https://github.com/mrclrchtr/supi/commit/615b710a432de81069c5e71d94cdfcc4cf5de154))
* **deps:** harden dependency supply-chain policy ([806e7aa](https://github.com/mrclrchtr/supi/commit/806e7aad75d8365de845f0bf12d2dcefdb648fdc))
* **deps:** lock file maintenance ([9768722](https://github.com/mrclrchtr/supi/commit/9768722b8837ede09a1c1c12679e1dc51c30a2e9))
* **deps:** lock file maintenance ([31f66ca](https://github.com/mrclrchtr/supi/commit/31f66ca10dcc867a7262b754b678fd13776748e8))
* **deps:** update actions/setup-java action to v6.2.0 ([4228082](https://github.com/mrclrchtr/supi/commit/4228082e73e4e7932db24a03a630c7c65d5e347f))
* **deps:** update dependency @types/node to v26.6.6 ([bcf06cf](https://github.com/mrclrchtr/supi/commit/bcf06cfd1cc70439d4df080e569544455d527ea5))
* **deps:** update dependency hk to v2.11.0 ([206df85](https://github.com/mrclrchtr/supi/commit/206df8596aa070cefc9e87cb0a5014b9465eb4c1))
* **deps:** update dependency pnpm to v12.17.0 ([e212c38](https://github.com/mrclrchtr/supi/commit/e212c380529d627323e7c0312c6e1ff8409dd094))
* **deps:** update Node lock to v24.22.2 ([5a1be20](https://github.com/mrclrchtr/supi/commit/5a1be20152e1eaf49168f87552728a0156b48765))
* **deps:** update pnpm/action-setup action to v6.1.1 ([3dd4202](https://github.com/mrclrchtr/supi/commit/3dd4202cc1d566b14392e80b19061ff7925dcc10))
* **deps:** update routine non-major dependencies ([3c9df6c](https://github.com/mrclrchtr/supi/commit/3c9df6c2bb2332c192cf708f0e51cde99e399464))
* **deps:** upgrade Pi to 1.5.0 ([f08a65c](https://github.com/mrclrchtr/supi/commit/f08a65c7a4d8e2231d683a69afd6989c7bec0421))
* **lsp:** clarify push-only diagnostic limitations ([1921be1](https://github.com/mrclrchtr/supi/commit/1921be15f76ecb2eec2ddb8a315cb23e170c094d))
* **lsp:** coordinate concurrent document enrollment ([b0e86d6](https://github.com/mrclrchtr/supi/commit/b0e86d6ea70014cb02fd3155433ee08db6846b2e))
* **lsp:** coordinate refactor planning with document enrollment ([30d66ae](https://github.com/mrclrchtr/supi/commit/30d66aea81cbab1fe72d4ea9794941ec275b03cc))
* **lsp:** report inferred-project warm-up gaps in workspace symbols ([b356b34](https://github.com/mrclrchtr/supi/commit/b356b347c85a4047fb77af248fb28f9595110996))
* **lsp:** report server stderr when initialize fails with EPIPE ([168b8e7](https://github.com/mrclrchtr/supi/commit/168b8e7eaec398025c64ca22931673e958781aca)), closes [#570](https://github.com/mrclrchtr/supi/issues/570)
* **lsp:** retain startup failure explanations in passive health ([7518842](https://github.com/mrclrchtr/supi/commit/7518842751adcd352a963b5d61f73000060756d1))
* **lsp:** scope workspace-symbol exclusion completeness ([65a9d2e](https://github.com/mrclrchtr/supi/commit/65a9d2e05e85c5a6df83edef6fbff2095d90a553))
* **lsp:** warm cold explicitly excluded workspace-symbol scopes ([66426a2](https://github.com/mrclrchtr/supi/commit/66426a223f504d696fda8245600044f9ae4d371e))
* **pi-docs-policy:** match current Pi documentation rule ([e26ca92](https://github.com/mrclrchtr/supi/commit/e26ca925fdd4d470e9757c8d12ef280edadba1bd))
* **tree-sitter:** exclude type-only import calls ([9178fae](https://github.com/mrclrchtr/supi/commit/9178fae04fa7bb236bff388e0831d2538a0eec97))
* **tree-sitter:** parse import types in generic calls ([3a9d94c](https://github.com/mrclrchtr/supi/commit/3a9d94c17c33a5a110e3056c5619db416d83d562))
* **ui:** respect host shortcuts and report waiting forms ([0fe59ae](https://github.com/mrclrchtr/supi/commit/0fe59ae34c576ad307ab7ef0773250413be53c68))
* **usage:** preserve provider cost provenance ([38ab159](https://github.com/mrclrchtr/supi/commit/38ab1597a70610742f4d3bd429420c0268dee0c2))


### Performance Improvements

* **commit:** streamline skill with read-only inspection ([4d32a4a](https://github.com/mrclrchtr/supi/commit/4d32a4a36f4943c549ed64c69327acc9b7d6ddc6))

## [11.2.0](https://github.com/mrclrchtr/supi/compare/v11.1.0...v11.2.0) (2026-11-01)


### Features

* **cache:** expose native cache forensics results ([68d7f24](https://github.com/mrclrchtr/supi/commit/68d7f24c31d63b034479e6a96f51f378d7621b9d)), closes [#539](https://github.com/mrclrchtr/supi/issues/539)
* **code-intelligence:** finish native structured tool results ([3c9198c](https://github.com/mrclrchtr/supi/commit/3c9198c0964afd2a3e79082eabd3ad313f810433)), closes [#537](https://github.com/mrclrchtr/supi/issues/537)
* **consulting:** configure additional read-only directories ([abca326](https://github.com/mrclrchtr/supi/commit/abca326336eac9d0ee8a0bdedfba5708a3eaf37b))
* **context:** add native results with focused attribution ([b493113](https://github.com/mrclrchtr/supi/commit/b493113acd93e40ab4175d65dd794cf5bff0c803)), closes [#538](https://github.com/mrclrchtr/supi/issues/538)
* **lsp:** support native-first TypeScript 7 launches ([809bf17](https://github.com/mrclrchtr/supi/commit/809bf1788c67ab4ea267db6724cad21ced6f8745)), closes [#553](https://github.com/mrclrchtr/supi/issues/553)
* **review:** add native results for report and audit readers ([2799bc5](https://github.com/mrclrchtr/supi/commit/2799bc5d02ed52b06bfcd1c329975f9a1430e0a9)), closes [#542](https://github.com/mrclrchtr/supi/issues/542)
* **review:** streamline reviewer handoffs ([3a90081](https://github.com/mrclrchtr/supi/commit/3a9008114be2a7e57dcdc8008216db07590fe265))


### Bug Fixes

* **agent:** clarify context handoffs for delegated work ([6031d69](https://github.com/mrclrchtr/supi/commit/6031d6936028925cf56cfe227767775fcbcb5a0a))
* **agent:** clarify direct-only delegation tool invocation ([518b381](https://github.com/mrclrchtr/supi/commit/518b381d3b5d7ac8800b7bb940e0fbd4104e8ea4)), closes [#541](https://github.com/mrclrchtr/supi/issues/541)
* **ask-user:** clarify direct invocation guidance ([d7bb596](https://github.com/mrclrchtr/supi/commit/d7bb5967b304a08ff4ef7a3b0b64e5d3bf17380f))
* **ci:** allow manual retries of release publishing ([9cd6562](https://github.com/mrclrchtr/supi/commit/9cd6562f9f0e57967563a85a980e1450955f7122))
* **ci:** publish npm packages on GitHub-hosted runners ([59ae4ce](https://github.com/mrclrchtr/supi/commit/59ae4ce1cb11936d63eff05a25afd8b30643ca45))
* **ci:** use Ubicloud runner for publishing ([57a3780](https://github.com/mrclrchtr/supi/commit/57a37803514e007950be5c839b178a94a7d081d1))
* **code-intelligence:** add explicit checks to the status inspector ([04c73db](https://github.com/mrclrchtr/supi/commit/04c73dbf201efd51c48bb94914847948adb87440))
* **code-intelligence:** clarify refactor failure messages ([5673f0b](https://github.com/mrclrchtr/supi/commit/5673f0b55ca02fdd40c8ec3face9abcc270ab999))
* **code-intelligence:** correct evidence reporting ([090f137](https://github.com/mrclrchtr/supi/commit/090f13789fb607884fe1355f37bc43c2e1a46024)), closes [#537](https://github.com/mrclrchtr/supi/issues/537)
* **code-intelligence:** redesign the status inspector ([cdc5160](https://github.com/mrclrchtr/supi/commit/cdc5160f263fafa7128076017545f95f2fd36248))
* **code-intelligence:** scroll the whole status overlay ([5360475](https://github.com/mrclrchtr/supi/commit/5360475a257ce6b0e7ce6bf0dc808f06e00acd8e))
* **consulting:** report denied targets and reject stale answers ([7d95680](https://github.com/mrclrchtr/supi/commit/7d9568025023944c22b7f84a2fc8040ed54f9014))
* **debug:** assess guidance quality and baseline token cost ([0a0085f](https://github.com/mrclrchtr/supi/commit/0a0085f3b8c297f254de77d5c50b94a32ed93100))
* **debug:** ground tooling retro recommendations in evidence ([6ee7560](https://github.com/mrclrchtr/supi/commit/6ee7560506b6099949d355dcf2d2da773e7e428c))
* **deps:** group Node.js and @types/node Renovate updates ([7165826](https://github.com/mrclrchtr/supi/commit/716582651710f180a69b78655301f351007cfd9a))
* **deps:** pin dependency @types/semver to 7.8.0 ([9df9c13](https://github.com/mrclrchtr/supi/commit/9df9c133431e8e493557dcd730c14ab5619f81ef))
* **deps:** update dependency @biomejs/biome to v2.6.3 ([0b4ed66](https://github.com/mrclrchtr/supi/commit/0b4ed66f62da2f78eb41ee7b5c456b098f93289e))
* **deps:** update dependency @biomejs/biome to v2.6.4 ([e1c3ddb](https://github.com/mrclrchtr/supi/commit/e1c3ddb83fd02892f4cb1c3ca9e370990d7e77be))
* **deps:** update dependency @types/node to v26.6.6 ([caca2a9](https://github.com/mrclrchtr/supi/commit/caca2a96e36cbef1d6ee09bf65f0aa3ad81d48bd))
* **deps:** update dependency hk to v2.10.0 ([66731a2](https://github.com/mrclrchtr/supi/commit/66731a25db770a9d70e97d4c85f5ff5ce6e64901))
* **deps:** update dependency mattpocock-skills to v1.3.2 ([3823282](https://github.com/mrclrchtr/supi/commit/3823282744322a69332b76f33b556992836415e9))
* **deps:** update dependency pnpm to v12.16.0 ([8c51172](https://github.com/mrclrchtr/supi/commit/8c51172788af552f68dd1603a104deb5724297ea))
* **deps:** update dependency pnpm to v12.16.1 ([9f1db85](https://github.com/mrclrchtr/supi/commit/9f1db85886e7390c66d5407e7a739f60224accdd))
* **deps:** update node and @types/node to v26 ([5c6cf8b](https://github.com/mrclrchtr/supi/commit/5c6cf8bb58acba1420e242758a3449edf93bc0bc))
* **deps:** update node.js to v26 ([3407493](https://github.com/mrclrchtr/supi/commit/34074937c9489d230e3ef00b7ad33ab805f933c4))
* **guidance:** update tool description to remove PI grep reference ([a239492](https://github.com/mrclrchtr/supi/commit/a23949268d4cc1065010357f9f7e59eb44d708ec))
* **lsp:** resolve root-aware TypeScript 6 compiler launches ([ad17369](https://github.com/mrclrchtr/supi/commit/ad173699d2b99ccdd980b4eaa0b75973a8f2c32a)), closes [#550](https://github.com/mrclrchtr/supi/issues/550)
* **lsp:** support native TypeScript unused-import refactors ([6277109](https://github.com/mrclrchtr/supi/commit/6277109d6ac18e9240b64852178810caa1fcc775)), closes [#554](https://github.com/mrclrchtr/supi/issues/554)
* **review:** tighten direct invocation guidance ([df984c7](https://github.com/mrclrchtr/supi/commit/df984c7c196ed4a46e5061d978388a126ed34d01))
* **skills:** refresh patches for upstream v1.3.2 ([17a227c](https://github.com/mrclrchtr/supi/commit/17a227ccc7e56d288e6af1d089c1654b264f7f64))
* **tools:** clarify review invocation and agent capabilities ([78a0bc9](https://github.com/mrclrchtr/supi/commit/78a0bc9ae8cd5fd8d1c921b9f3698a1c3b83c5d8))
* **web:** honor abs_links for HTML conversion ([84fd911](https://github.com/mrclrchtr/supi/commit/84fd91130c8ec10634df8ebc48dc10a325274cbc))
* **web:** include requested URLs in HTTP fetch errors ([1c919e5](https://github.com/mrclrchtr/supi/commit/1c919e5c33dccdd661e6c3ce9f44dc935a2fda11))

## [11.1.0](https://github.com/mrclrchtr/supi/compare/v11.0.1...v11.1.0) (2026-10-26)


### Features

* **agent-runtime:** add optional post-result retrospectives ([c086d01](https://github.com/mrclrchtr/supi/commit/c086d01b2f2c51cf825769ecb047ef4c90338cfa))
* **agent:** enable codemode in built-in profiles ([e631c36](https://github.com/mrclrchtr/supi/commit/e631c3686745988677b22e4f3c70a0ff4ea99c24))
* **agents:** add opt-in codemode for Agent Runs and Review ([e8c4643](https://github.com/mrclrchtr/supi/commit/e8c4643ced10492e4262ae7bf8972badfe3f12ea))
* **code-intelligence:** add consent-gated Gradle observations ([ff2a024](https://github.com/mrclrchtr/supi/commit/ff2a02471b0cdae6e318f645a02d9e7f501ccebe)), closes [#509](https://github.com/mrclrchtr/supi/issues/509)
* **code-intelligence:** expose structured navigation results ([30dbbd9](https://github.com/mrclrchtr/supi/commit/30dbbd977ab07f2a893030a2d75603ab394d32bb))
* **debug:** add historical retrospective gathering skill ([950cc3c](https://github.com/mrclrchtr/supi/commit/950cc3c5a1b896e9d58b462ec47de0fa5c6a71c6))
* **debug:** add snapshot-backed retrospective reads ([b2f992c](https://github.com/mrclrchtr/supi/commit/b2f992c934536a0d0182c8b088c20bd8a956aac7))
* **debug:** expose native structured tool results ([d530c0c](https://github.com/mrclrchtr/supi/commit/d530c0cebec153ba4cce62eaabde87210e7b7cbe))
* enable discovery tools in agent and reviewer sessions ([6928fa7](https://github.com/mrclrchtr/supi/commit/6928fa74b7342fb6bcd8492d6343cf46c44380a9))
* **web:** expose native structured tool results ([229f1ed](https://github.com/mrclrchtr/supi/commit/229f1ed7288e52b6d718e9081c49f93dc5d7ddb0))


### Bug Fixes

* **agent:** clarify exhausted conversation list pages ([edad79f](https://github.com/mrclrchtr/supi/commit/edad79fa0b4504c95f321663e382ba5119cf5c16))
* **agent:** clarify task status and correlate retrospectives ([6cb23e9](https://github.com/mrclrchtr/supi/commit/6cb23e958c2d22b1a5fac2ed2797252de213efad))
* **code-intelligence:** bound workspace previews by evidence rows ([5cfc16e](https://github.com/mrclrchtr/supi/commit/5cfc16e4ee8906ea734b044d078d85b612ee9b34))
* **code-intelligence:** clarify AST scan skip reporting ([d7ca586](https://github.com/mrclrchtr/supi/commit/d7ca5869dce76b4803e3656fcdca6542b8e0614e)), closes [#469](https://github.com/mrclrchtr/supi/issues/469)
* **code-intelligence:** clarify Gradle failure evidence ([d6c72ab](https://github.com/mrclrchtr/supi/commit/d6c72ab36e70dd5ffb67dd9d2dfd1865a76c84fc)), closes [#509](https://github.com/mrclrchtr/supi/issues/509)
* **code-intelligence:** compact workspace orientation evidence ([f54cd3f](https://github.com/mrclrchtr/supi/commit/f54cd3fd094a7bb3d6641bf8b451a3330ce2d168))
* **code-intelligence:** condition captured overview links ([fce40c5](https://github.com/mrclrchtr/supi/commit/fce40c5b3b11b350939bf46e7c66c84a9bef00de))
* **code-intelligence:** distinguish evidence and preview counts ([1c84a57](https://github.com/mrclrchtr/supi/commit/1c84a572a22f9fe32e9318827837dc862b4c809c))
* **code-intelligence:** honor .gitignore in broad AST scans ([43ae5cc](https://github.com/mrclrchtr/supi/commit/43ae5ccc5160abed3dc7a942a5bf8569aef04d6e)), closes [#469](https://github.com/mrclrchtr/supi/issues/469)
* **code-intelligence:** make symlink focus failures actionable ([93b8878](https://github.com/mrclrchtr/supi/commit/93b88785a81d0c897e1142c9d65bb0168ce55120))
* **deps:** align language server release family ([3f53d26](https://github.com/mrclrchtr/supi/commit/3f53d26dcb9e5a8217b1398185352594b7fc91c0))
* **deps:** lock file maintenance ([8ed97e1](https://github.com/mrclrchtr/supi/commit/8ed97e122537104933bfd3ae7d64122bf62cd833))
* **deps:** lock file maintenance ([3a3e37f](https://github.com/mrclrchtr/supi/commit/3a3e37f902a6dd3587b38a30475d050cc5ab4c1d))
* **deps:** satisfy Biome 2.6 checks ([d22caba](https://github.com/mrclrchtr/supi/commit/d22caba5a538ac8a67e700e00ab05e544684f97c))
* **deps:** synchronize pnpm baseline pin with Renovate ([204b305](https://github.com/mrclrchtr/supi/commit/204b305b61c4d7089202557186e29488564c30c1))
* **deps:** update dependency @biomejs/biome to v2.6.2 ([9855b4e](https://github.com/mrclrchtr/supi/commit/9855b4e7aefa52924e08880b643cedcf16864058))
* **deps:** update dependency hk to v2.8.1 ([109eaea](https://github.com/mrclrchtr/supi/commit/109eaea0fa01a59364c7947b1669ae8a59c47ec3))
* **deps:** update dependency hk to v2.9.0 ([cc69a28](https://github.com/mrclrchtr/supi/commit/cc69a2826507b38350fa22c87094b6ac52f0db07))
* **deps:** update dependency vscode-jsonrpc to v10 ([ee119cb](https://github.com/mrclrchtr/supi/commit/ee119cb14103ede05c2cca3d5e4a29a963927610))
* **deps:** update vscode-languageserver-node to v3.18.5 ([412fa71](https://github.com/mrclrchtr/supi/commit/412fa7112bc7dbb821f338c638b922d3d3540b74))
* **lsp:** back off ContentModified semantic retries ([9e02add](https://github.com/mrclrchtr/supi/commit/9e02add1fb1a2645ccc42ce1517486b793c78195))
* **tree-sitter:** parse type-only star exports and import arrays ([7facaba](https://github.com/mrclrchtr/supi/commit/7facaba3624f3828748e008078b8cf438a91deec))
* **web:** adopt official Context7 SDK ([63cbd18](https://github.com/mrclrchtr/supi/commit/63cbd1855a3833662f31e26c94212e673525e393))


### Performance Improvements

* **code-intelligence:** bound inline model previews ([fecf68c](https://github.com/mrclrchtr/supi/commit/fecf68cdf6f104f81e94d78e208543d2af290f88))
* **code-intelligence:** compact navigation result text ([4106639](https://github.com/mrclrchtr/supi/commit/410663928e5b3fdbd235b973151d6efd675f51cc))
* **code-intelligence:** defer ancillary directory navigation ([241bb1b](https://github.com/mrclrchtr/supi/commit/241bb1b720ed3d85d2f4bbfd60b8bec5a8acf928))

## [11.0.1](https://github.com/mrclrchtr/supi/compare/v11.0.0...v11.0.1) (2026-10-22)


### Bug Fixes

* **deps:** update commitlint monorepo to v21.2.4 ([629bbb3](https://github.com/mrclrchtr/supi/commit/629bbb39b3b55b6ecca062c39d810bcc1b285f74))
* **deps:** update dependency ignore to v7.0.13 ([0f8e806](https://github.com/mrclrchtr/supi/commit/0f8e806ad3f51ec08e6d06ec03b39d7d8f491fd5))
* **deps:** update dependency mattpocock-skills to v1.3.1 ([b383dbb](https://github.com/mrclrchtr/supi/commit/b383dbbf58826e60ec0b92709f3bccfe1dd87860))
* **deps:** update dependency pkl to v0.32.2 ([c43b125](https://github.com/mrclrchtr/supi/commit/c43b12531727981925a1c8800cebde171508d2b0))
* **deps:** update node.js to lts ([c4297f9](https://github.com/mrclrchtr/supi/commit/c4297f94806c36c9a4ddf23b141e77fe1d99b08a))
* **skills:** adapt the v1.3.1 catalog update ([3f23238](https://github.com/mrclrchtr/supi/commit/3f23238903361a82b28982c1c6f7e7fedaa04ada)), closes [#475](https://github.com/mrclrchtr/supi/issues/475)
* **skills:** align patches with simplified review and implement skills ([aa3006b](https://github.com/mrclrchtr/supi/commit/aa3006b9dc01d57bcea9410e066dd4f6f6582a7e))
* **skills:** limit catalog to patched skills ([9e89645](https://github.com/mrclrchtr/supi/commit/9e896453296b393734dcad56f79868938cc283d5))

## [11.0.0](https://github.com/mrclrchtr/supi/compare/v10.0.0...v11.0.0) (2026-10-21)


### ⚠ BREAKING CHANGES

* **agent:** agent_run tasks now select new: { profile } or

### Features

* **agent:** add resumable delegation conversations ([653ee7b](https://github.com/mrclrchtr/supi/commit/653ee7b6ce93d504cdb2693a9475f0874cd6b97c))
* **code-intelligence:** implement common language capabilities ([03b48b8](https://github.com/mrclrchtr/supi/commit/03b48b822a7cc742293762f5778a26e5641dec7e))


### Bug Fixes

* **agent:** clarify collection and selector messages ([b65411b](https://github.com/mrclrchtr/supi/commit/b65411b87a6c5e8473c51df196d753433b817aed))
* **ci:** correct language baseline provisioning and cleanup ([f1ef3c1](https://github.com/mrclrchtr/supi/commit/f1ef3c16d98e5dae1cad3ecad181d7c28cc6c58a))
* **ci:** install the pinned standalone Rust Analyzer artifact ([c6293fd](https://github.com/mrclrchtr/supi/commit/c6293fd1d6ebb3ef49cd3f15fd0cbfae6a048d73))
* **ci:** verify native prerequisite identity across platforms ([c757498](https://github.com/mrclrchtr/supi/commit/c75749892e62806f685a755238e78ae67232cc3f))
* **code-intelligence:** address language baseline follow-ups ([ffc1503](https://github.com/mrclrchtr/supi/commit/ffc1503f36c87f11ca5a756b9d80c0910622bc7d))
* **code-intelligence:** close final language baseline review gaps ([87888da](https://github.com/mrclrchtr/supi/commit/87888da3ebcbc8cdcd7e00a2b4cb33b75021eb48))
* **code-intelligence:** guard rename freshness and callee grammar ([a6b57b9](https://github.com/mrclrchtr/supi/commit/a6b57b952573aee9366bfcfecc032654515a6a04))
* **code-intelligence:** resolve Rust function items ([8822b13](https://github.com/mrclrchtr/supi/commit/8822b1344bc6bdf4dc96c2012c95cbcd559c035c))
* **consulting:** report safe failure reasons and debug events ([2273086](https://github.com/mrclrchtr/supi/commit/22730860364de36f1d3ad6f670e7508fbfb856f7))
* **deps:** lock file maintenance ([38ca191](https://github.com/mrclrchtr/supi/commit/38ca1919576b1d1dc302ce485a6b64842157056f))
* **deps:** update dependency hk to v2.7.1 ([f765891](https://github.com/mrclrchtr/supi/commit/f765891af4e8fb2aeea6f1b656d0957f104ece37))
* **deps:** update dependency hk to v2.8.0 ([77a489f](https://github.com/mrclrchtr/supi/commit/77a489f4f24bd464bec51375ba5dd0d96564a197))
* **deps:** update github actions ([eb71846](https://github.com/mrclrchtr/supi/commit/eb71846754ace9be625c35ae81661fffa7706bd4))
* **deps:** update github actions ([f77ccad](https://github.com/mrclrchtr/supi/commit/f77ccad2ed2e4b2e5da69a877ef44969407b441f))
* **lsp:** retry ContentModified with stable semantic inputs ([d2cedce](https://github.com/mrclrchtr/supi/commit/d2cedcee2d88bb6b7bda54c739d006557bcb0cfe))

## [10.0.0](https://github.com/mrclrchtr/supi/compare/v9.1.2...v10.0.0) (2026-10-18)


### ⚠ BREAKING CHANGES

* **agent:** Read-only agent_run calls default to background in TUI and RPC. Use mode: "foreground" for awaited results.

### Features

* **agent:** add session-owned background delegation ([640d207](https://github.com/mrclrchtr/supi/commit/640d2072d0da1a897d3e73785f45848dfe42e9c5))
* **code-intelligence:** add bounded workspace navigation ([5672c4f](https://github.com/mrclrchtr/supi/commit/5672c4fc8ae5d8d388521e78b6d94db21dfaf5c5))


### Bug Fixes

* **agent:** clarify provider errors and suppress stale notices ([b1f22f0](https://github.com/mrclrchtr/supi/commit/b1f22f05575497a8ce544a599eb652be70c1be3e))
* **deps:** update dependency vitest to v5.0.5 ([c35d2f9](https://github.com/mrclrchtr/supi/commit/c35d2f9334fc39d24f9a6d588b00640fb9add73a))
* **deps:** update pnpm to v12.14.0 ([8af38f7](https://github.com/mrclrchtr/supi/commit/8af38f7e26e3d91b6517c9d47db1a35747552615))

## [9.1.2](https://github.com/mrclrchtr/supi/compare/v9.1.1...v9.1.2) (2026-10-18)


### Bug Fixes

* **code-intelligence:** clarify symbol candidate results ([a3213ff](https://github.com/mrclrchtr/supi/commit/a3213ff86d082bbf1f7dc2363960aad04361e5bb))
* **code-intelligence:** guide scoped symbol recovery ([feceb04](https://github.com/mrclrchtr/supi/commit/feceb04c9e731cb091b3d74201223cd414f2e3dd)), closes [#503](https://github.com/mrclrchtr/supi/issues/503)
* **deps:** update dependency jsdom to v30.1.3 ([88849d0](https://github.com/mrclrchtr/supi/commit/88849d07e408f64ff5eabf1e846442810bc12ecb))
* **lsp:** deduplicate workspace symbol exclusion paths ([8c5773e](https://github.com/mrclrchtr/supi/commit/8c5773e9a271a8b4dc41c9db856330662072cdcd))
* **lsp:** respect scopes when warming workspace symbols ([7879457](https://github.com/mrclrchtr/supi/commit/78794575e6d755c5b51f73f88594d8907a4b0190)), closes [#503](https://github.com/mrclrchtr/supi/issues/503)

## [9.1.1](https://github.com/mrclrchtr/supi/compare/v9.1.0...v9.1.1) (2026-10-16)


### Bug Fixes

* **tree-sitter:** launch Node workers from Bun parents ([6eaea43](https://github.com/mrclrchtr/supi/commit/6eaea432f780dc1c1d6a44d65c1675d6940aad8b)), closes [#501](https://github.com/mrclrchtr/supi/issues/501)

## [9.1.0](https://github.com/mrclrchtr/supi/compare/v9.0.0...v9.1.0) (2026-10-16)


### Features

* **installer:** add scoped package selection CLI ([160a888](https://github.com/mrclrchtr/supi/commit/160a888fb00d6d419fe2bbe3ff8c49e1f00fbee2))


### Bug Fixes

* **ci:** keep skill patch checkouts at LF ([58f8d29](https://github.com/mrclrchtr/supi/commit/58f8d296a3acdbc2e672bdfb6461c2648ad039f1))
* **deps:** pin dependency @types/cross-spawn to 6.0.6 ([268df36](https://github.com/mrclrchtr/supi/commit/268df365067881b4150578e62f4a9d17690644cb))

## [9.0.0](https://github.com/mrclrchtr/supi/compare/v8.0.1...v9.0.0) (2026-10-16)


### ⚠ BREAKING CHANGES

* **consulting:** Replace supi-antigravity and antigravity_run with supi-consulting and consulting_run. Use consulting.agentToolEnabled, start new handles, and sign in to the new isolated home.

### Features

* **agent:** add per-profile enablement settings ([14bde60](https://github.com/mrclrchtr/supi/commit/14bde60b5543ae68081a674b718770f959525acf))
* **extras:** add session capability profiles ([99ac991](https://github.com/mrclrchtr/supi/commit/99ac991b8a4f88524dc045c2ffc227993c1a9ca0))
* **latex:** add structural LaTeX support ([dd1e94a](https://github.com/mrclrchtr/supi/commit/dd1e94ae1e68e94c7af2e5ddb738ba163cc25f4d))
* **prompt-improver:** add user-approved prompt improvement ([82ab416](https://github.com/mrclrchtr/supi/commit/82ab416570642138a4e428b30528640c7f3198ab))


### Bug Fixes

* **agent-runtime:** close viewer when Ask User opens ([b5453df](https://github.com/mrclrchtr/supi/commit/b5453df30815e464bbe8259455d7744d2d9a5405))
* **deps:** keep Pi upgrades manual during lock maintenance ([493f7e3](https://github.com/mrclrchtr/supi/commit/493f7e317f755b9a45fc15973a73f25e9eb26b6e))
* **deps:** lock file maintenance ([8772c1f](https://github.com/mrclrchtr/supi/commit/8772c1feca17ff4e9ad2aa0333ce2de3fc434b32))
* **deps:** lock file maintenance ([944d1fd](https://github.com/mrclrchtr/supi/commit/944d1fdacc6968dc5ec7e2dd30dc150862145a0e))
* **deps:** update actions/create-github-app-token action to v3.3.0 ([356437c](https://github.com/mrclrchtr/supi/commit/356437c7005ba1460392eea1f1ca51ad35c3da08))
* **deps:** update actions/setup-node action to v7.1.0 ([0ae97df](https://github.com/mrclrchtr/supi/commit/0ae97dfe46d6ce732941bbc01bb15389f799e574))
* **deps:** update dependency @biomejs/biome to v2.5.15 ([29f663a](https://github.com/mrclrchtr/supi/commit/29f663af8e7edf341cbfc10b3cc469f406b2e861))
* **deps:** update dependency @types/node to v25.9.9 ([86e8c2b](https://github.com/mrclrchtr/supi/commit/86e8c2bed575d4b7e68c5f09307b766b2f67d28c))
* **deps:** update dependency hk to v2.5.0 ([4e9d9db](https://github.com/mrclrchtr/supi/commit/4e9d9db6d7233bbf3132d0af261820205dc85297))
* **deps:** update dependency hk to v2.6.0 ([6972dd4](https://github.com/mrclrchtr/supi/commit/6972dd4fee984643f4ad95623f50c90635c2b7a2))
* **deps:** update dependency hk to v2.7.0 ([0444c94](https://github.com/mrclrchtr/supi/commit/0444c94556156b608fa88c85ffc9276a7f02c6b1))
* **deps:** update dependency ignore to v7.0.11 ([458d93f](https://github.com/mrclrchtr/supi/commit/458d93f4699c179d7253db76f1f48809d93b75b8))
* **deps:** update dependency jsdom to v30.1.2 ([82f68e5](https://github.com/mrclrchtr/supi/commit/82f68e5ae819c9fb1ffc16eae6440eb2ea968869))
* **deps:** update dependency tree-sitter-cli to v0.27.1 ([7336095](https://github.com/mrclrchtr/supi/commit/733609532bf088eac0ff58205f5e4ff001ca2e54))
* **deps:** update dependency typescript-language-server to v6.0.2 ([bf0ef90](https://github.com/mrclrchtr/supi/commit/bf0ef906ebd1fa96fcf5027a04bfe824a8ccf98b))
* **deps:** update dependency vitest to v5.0.3 ([fce020b](https://github.com/mrclrchtr/supi/commit/fce020b21b97efb8a97ba81140c96070d8aff715))
* **deps:** update dependency vitest to v5.0.4 ([6ff4075](https://github.com/mrclrchtr/supi/commit/6ff4075170a2210878ecc2330974ee70f3ea6c00))
* **deps:** update dependency web-tree-sitter to v0.27.1 ([739114c](https://github.com/mrclrchtr/supi/commit/739114c320607afef0afb88335f8db9f5790fd86))
* **deps:** update dependency web-tree-sitter to v0.27.1 ([14a9267](https://github.com/mrclrchtr/supi/commit/14a92678d1cc2839fbe1f21d5aa413a76f15c439))
* **deps:** update github actions ([81069d7](https://github.com/mrclrchtr/supi/commit/81069d700d4f7ba014562b5a752a61ba7327e251))
* **deps:** update node.js to lts ([caf719b](https://github.com/mrclrchtr/supi/commit/caf719bfa5ae43e648120f7cbd6bbb1653256e28))
* **deps:** update Pi packages to v1.3.0 ([d957b1a](https://github.com/mrclrchtr/supi/commit/d957b1a236652aa5ac251a107497af8683895292))
* **deps:** update pnpm to v12.10.0 ([e7e535b](https://github.com/mrclrchtr/supi/commit/e7e535b2b081b5ee5c3ff10c31371f33a2d1f372))
* **deps:** update pnpm to v12.10.1 ([77f9caf](https://github.com/mrclrchtr/supi/commit/77f9caf12ba7b603306b8e175fcbbae8d8155046))
* **deps:** update pnpm to v12.11.0 ([0f9d56c](https://github.com/mrclrchtr/supi/commit/0f9d56c5145f802f42c224f7e7eacaa5ca6e5344))
* **deps:** update pnpm to v12.11.1 ([558efe1](https://github.com/mrclrchtr/supi/commit/558efe16ac79bc8cbf0161047480188bf51c29ff))
* **deps:** update pnpm to v12.11.2 ([cabdaed](https://github.com/mrclrchtr/supi/commit/cabdaedc20b7cc856491aabb409a88fe3d666ed8))
* **deps:** update pnpm to v12.13.0 ([de6729e](https://github.com/mrclrchtr/supi/commit/de6729edbb65d6fc3ce8aaf2692a5f9383b84598))
* **deps:** update pnpm to v12.8.2 ([9e7ee2d](https://github.com/mrclrchtr/supi/commit/9e7ee2d94f4d59605abe34830c9a703d41a6193e))
* **deps:** update pnpm to v12.9.0 ([f53309b](https://github.com/mrclrchtr/supi/commit/f53309bd735687e21ef4a92e5624a45b11ed53a2))
* **deps:** update pnpm to v12.9.1 ([f634aab](https://github.com/mrclrchtr/supi/commit/f634aabbe4184f4b22d779527cb519ba4c3cd91c))
* **deps:** upgrade Pi to 1.0.3 ([138f78f](https://github.com/mrclrchtr/supi/commit/138f78fc593d3bfdb190f66f80814fc8c0b413c7))
* **deps:** upgrade Pi to 1.2.0 ([43009ab](https://github.com/mrclrchtr/supi/commit/43009ab0e8b8d5a100460658ef34b2f6fb5cfee4))
* **latex:** anchor heading renames and parse label underscores ([3f4b417](https://github.com/mrclrchtr/supi/commit/3f4b4175b492392259eef7d8489a4dc70df8d595))
* **latex:** resolve label targets by key identity ([5c67f06](https://github.com/mrclrchtr/supi/commit/5c67f061ddd1382b3060ee382a5af8934b1a8a40))
* **lint:** satisfy Biome 2.5.15 checks ([2afb165](https://github.com/mrclrchtr/supi/commit/2afb165a6348a180284c1cc6ff255d3ba6829641))
* **lsp:** surface server stderr tail in initialize failure errors ([b6e4fcb](https://github.com/mrclrchtr/supi/commit/b6e4fcba9c7c56cb65c7172de0678f652fc47a62))
* **pi-upgrade:** apply upgrades without dry-run or confirmation ([8348892](https://github.com/mrclrchtr/supi/commit/834889209484620c33416f917935ce61bfd54e8a))
* **skill:** add guideline to avoid using sub-agents ([a6f6e1f](https://github.com/mrclrchtr/supi/commit/a6f6e1f60fbf8f499d4d6b6b9e3036c28f6bb3ec))
* **skills:** sync commit patch with catalog skill ([d71a8fd](https://github.com/mrclrchtr/supi/commit/d71a8fd1ecbd396e2f2a1b22a391bc27b52838a4))
* **tree-sitter:** isolate parser from V8 memory spikes ([716d966](https://github.com/mrclrchtr/supi/commit/716d966f41dd15c10258d619196f349f929ed715))
* **tree-sitter:** refresh CLI metadata ([3efc05b](https://github.com/mrclrchtr/supi/commit/3efc05b73f7ac6defe0b2a2f386ee7b37f8de33b))


### Performance Improvements

* **ci:** reduce verification time and repeated test setup ([bb86f49](https://github.com/mrclrchtr/supi/commit/bb86f49606a6f3c7a72342480c0c69cb5baedb0e))


### Code Refactoring

* **consulting:** replace the Antigravity package ([07ce5ee](https://github.com/mrclrchtr/supi/commit/07ce5ee9d2f392fb583ec2ed61d0ce5e2b050c94))

## [8.0.1](https://github.com/mrclrchtr/supi/compare/v8.0.0...v8.0.1) (2026-10-02)


### Bug Fixes

* **context:** declare typebox as a host-provided peer ([7847619](https://github.com/mrclrchtr/supi/commit/78476190b3523fb216e0dfd91b5e1ff1ec057af5))

## [8.0.0](https://github.com/mrclrchtr/supi/compare/v7.4.0...v8.0.0) (2026-10-02)


### ⚠ BREAKING CHANGES

* **agent-runtime:** migrate Pi prompt and steering dispositions
* **lsp:** Replace lsp.exclude with code-intelligence.exclude. Move existing exclusion lists to the new key and reload or restart.

### Features

* **lsp:** extract runtime reliability improvements ([046520a](https://github.com/mrclrchtr/supi/commit/046520a3a3470fbcdaeac2ab81770bd81047d3cd))


### Bug Fixes

* **agent-runtime:** migrate Pi prompt and steering dispositions ([c287f8a](https://github.com/mrclrchtr/supi/commit/c287f8add9c5795774cecb5c53ff9229b830c085)), closes [#453](https://github.com/mrclrchtr/supi/issues/453)
* **deps:** update dependency pnpm to latest ([1b1a0a4](https://github.com/mrclrchtr/supi/commit/1b1a0a456e4472a474549313b3386596fbce7372))
* **deps:** update pnpm to v12.7.0 ([8c80556](https://github.com/mrclrchtr/supi/commit/8c805566372ec48357dc270266b196f36d019ce6))
* **deps:** update pnpm to v12.8.0 ([144ce5b](https://github.com/mrclrchtr/supi/commit/144ce5b96bca0bfd703c961f14264e09b0585c37))
* **deps:** update pnpm to v12.8.0 ([8cc5fab](https://github.com/mrclrchtr/supi/commit/8cc5faba3cb8349899f4d2354d63ce5c5921abc1))
* **deps:** update pnpm to v12.8.1 ([922ac50](https://github.com/mrclrchtr/supi/commit/922ac5053388811fc4148f372b269f98faf3fc26))
* **lsp:** reject conflicting homes and align alias reporting ([69feb1f](https://github.com/mrclrchtr/supi/commit/69feb1f75e39ccf716de60a2528b4e3a0fad9ad3))
* **tools:** keep user forms and agent runs model-only ([72c4fbb](https://github.com/mrclrchtr/supi/commit/72c4fbbc7a67a6d5d55adde95300d73d23831bbd)), closes [#455](https://github.com/mrclrchtr/supi/issues/455)

## [7.4.0](https://github.com/mrclrchtr/supi/compare/v7.3.1...v7.4.0) (2026-09-28)


### Features

* **agent-runtime:** add fast run switching ([11c74e1](https://github.com/mrclrchtr/supi/commit/11c74e1f80bd96ffac7def122a493f57f89085ce))
* **agent-runtime:** add searchable /agents task viewer ([5fe0a74](https://github.com/mrclrchtr/supi/commit/5fe0a743109e84926afd400dfee16334eb9b58e4))


### Bug Fixes

* **agent-runtime:** keep review controls accessible and fence steering ([91bf316](https://github.com/mrclrchtr/supi/commit/91bf316c48004b877e1c3a4ea79586d74aebacf0))
* **agent-runtime:** remove run events from agents UI ([8955eee](https://github.com/mrclrchtr/supi/commit/8955eee4ed98f3f2e138265421be30b6d405770d))
* **deps:** update dependency vitest to v5.0.2 ([35da919](https://github.com/mrclrchtr/supi/commit/35da919952fd9e03a14633e2542612982d268dd1))

## [7.3.1](https://github.com/mrclrchtr/supi/compare/v7.3.0...v7.3.1) (2026-09-28)


### Bug Fixes

* **deps:** lock file maintenance ([b61e3fb](https://github.com/mrclrchtr/supi/commit/b61e3fb6683f0ebb3a067c1db5c21fd1ade5a921))
* **deps:** update dependency hk to v2.2.0 ([1fbc7dd](https://github.com/mrclrchtr/supi/commit/1fbc7dd4d867e8e18b77b6c45fc0e518d29d41dc))
* **deps:** update dependency hk to v2.3.0 ([3422c80](https://github.com/mrclrchtr/supi/commit/3422c80a0ce4fb402b50729898b89fa5566669bd))
* **deps:** update dependency hk to v2.3.1 ([e8acb07](https://github.com/mrclrchtr/supi/commit/e8acb07b76a97c2b8ce8cb9a4f371b3b349eb32d))
* **deps:** update dependency hk to v2.4.0 ([848f34c](https://github.com/mrclrchtr/supi/commit/848f34c27b0e64343f8896133f1c294684e84239))
* **deps:** update dependency ignore to v7.0.10 ([d67b698](https://github.com/mrclrchtr/supi/commit/d67b698454a672097dce8d1e470ee7680d509c00))
* **deps:** update dependency jsdom to v30.1.1 ([c6b6df2](https://github.com/mrclrchtr/supi/commit/c6b6df2f1e9033b94791f489a851c724928488d0))
* **deps:** update dependency pnpm to latest ([18ac634](https://github.com/mrclrchtr/supi/commit/18ac634c20280db2751901243da4d5d0e9df15f5))
* **deps:** update dependency typescript-language-server to v6.0.1 ([feeede5](https://github.com/mrclrchtr/supi/commit/feeede5a9fe1244766bf48a14c7a1748605f6458))
* **deps:** update pi to v0.87.1 ([0a93e06](https://github.com/mrclrchtr/supi/commit/0a93e06745248067620a118548055ffebabbdbff))
* **deps:** update pnpm to v12.6.0 ([45ca526](https://github.com/mrclrchtr/supi/commit/45ca526b6187de141873f220027635ee0c0ca4a6))

## [7.3.0](https://github.com/mrclrchtr/supi/compare/v7.2.1...v7.3.0) (2026-09-24)


### Features

* **agent:** add fullscreen run transcript viewer ([90851b0](https://github.com/mrclrchtr/supi/commit/90851b0d9090b97c5b3e535a6646a4d32337fe80))
* **core:** add shared TUI list helpers ([b8840f2](https://github.com/mrclrchtr/supi/commit/b8840f29be8330b640f57b5e4aa34e2a33809f49))
* **extras:** add session capability controls ([7e9aa76](https://github.com/mrclrchtr/supi/commit/7e9aa76553447134639d1d5abf3218767076f08c))
* **extras:** improve session capabilities UI ([618df08](https://github.com/mrclrchtr/supi/commit/618df086ecc9fd48ea84f286ed3ba0977f95afa6))


### Bug Fixes

* **agent:** align viewer shortcuts with PI defaults ([eb80339](https://github.com/mrclrchtr/supi/commit/eb8033974099c31ee13efedca3fbd8b048568524))
* **deps:** update commitlint monorepo to v21.2.3 ([472e1fb](https://github.com/mrclrchtr/supi/commit/472e1fb56cda7ba00d63c3088fd8dd485c0e962d))
* **deps:** update dependency hk to v2.1.0 ([7a2ed35](https://github.com/mrclrchtr/supi/commit/7a2ed3507f01cfd6470d67b5d93222859bf84370))
* **extras:** show session capabilities in the input area ([58ae3bf](https://github.com/mrclrchtr/supi/commit/58ae3bfceef4b9a282cfea0091f995186d54c252))

## [7.2.1](https://github.com/mrclrchtr/supi/compare/v7.2.0...v7.2.1) (2026-09-22)


### Bug Fixes

* **deps:** update dependency @types/node to v25.9.8 ([cdab411](https://github.com/mrclrchtr/supi/commit/cdab411dbe3d2b6fe130768abe9cb7d8559987d6))
* **deps:** update pi to v0.87.0 ([66d0927](https://github.com/mrclrchtr/supi/commit/66d0927f3c8f833c7fec8a1c90bbe6df003fc33d))
* **deps:** update pnpm to v12.5.1 ([7d5eb76](https://github.com/mrclrchtr/supi/commit/7d5eb76d923cf8ba0daabf33e353596d047065ce))
* **skills:** apply model invocation overrides to PI prompts ([463f2e7](https://github.com/mrclrchtr/supi/commit/463f2e7180e6449a4b33b86074d6665da981bcb9))

## [7.2.0](https://github.com/mrclrchtr/supi/compare/v7.1.1...v7.2.0) (2026-09-21)


### Features

* **web:** add bx-backed web search ([88cc0d5](https://github.com/mrclrchtr/supi/commit/88cc0d53664287aeb10d67cc104de94abff7e969))


### Bug Fixes

* **agent:** close /agents before ask_user on Escape ([2a348fd](https://github.com/mrclrchtr/supi/commit/2a348fdbe25992cee848ab3955939408377dee1b))
* **deps:** update pnpm to v12.5.0 ([c01f78b](https://github.com/mrclrchtr/supi/commit/c01f78b198ef6a0ea7c1ca1f9f7bdaf194ea2eef))
* **extras:** remove [@path](https://github.com/path) guidance ([e217d7e](https://github.com/mrclrchtr/supi/commit/e217d7e8efff7e56ef5f494890618e9feebd20b7))
* **extras:** use structured path guidance ([cd02f4a](https://github.com/mrclrchtr/supi/commit/cd02f4a2d82dfb74908b0f5e5891d4f62c1ee961))

## [7.1.1](https://github.com/mrclrchtr/supi/compare/v7.1.0...v7.1.1) (2026-09-21)


### Bug Fixes

* **deps:** lock file maintenance ([0869e4c](https://github.com/mrclrchtr/supi/commit/0869e4cddb5934d4370257303b4f5ddab1dba6dc))
* **deps:** satisfy Biome 2.5.14 promise checks ([74ac295](https://github.com/mrclrchtr/supi/commit/74ac295543fb3cf97aacd9e6b0c8a21bfa332c5b))
* **deps:** update dependency @biomejs/biome to v2.5.14 ([8b3f0fb](https://github.com/mrclrchtr/supi/commit/8b3f0fbbde724f000fb139172c13a0c7e0c7bab7))
* **deps:** update dependency @types/node to v25.9.7 ([caafd22](https://github.com/mrclrchtr/supi/commit/caafd2230e23c83b64e236c0ec18affba2468aac))
* **deps:** update dependency jsdom to v30.1.0 ([6030d4e](https://github.com/mrclrchtr/supi/commit/6030d4ebdaf90d714fa4ffea995364c6fc81f7b7))
* **deps:** update dependency typebox to v1.3.31 ([14dbe35](https://github.com/mrclrchtr/supi/commit/14dbe356d4fa3207338d22a6db89ad608cea9ffa))
* **deps:** update dependency typebox to v1.3.32 ([bea546d](https://github.com/mrclrchtr/supi/commit/bea546dc5a5b42490173abf4fa7c42e74ad84245))
* **deps:** update dependency typebox to v1.3.33 ([de6edbb](https://github.com/mrclrchtr/supi/commit/de6edbb5ff619e0829a5e76c81e5f6c158bd1c24))
* **deps:** update dependency vitest to v5.0.1 ([f138dee](https://github.com/mrclrchtr/supi/commit/f138deeda278e269b7e3adc8699d43e0552969ac))
* **deps:** update pnpm to v12.4.2 ([89921bd](https://github.com/mrclrchtr/supi/commit/89921bdfe5f3bf0111a83d66695e4696493c8371))
* **prompt-suggestions:** use Pi registry simple completions ([45a4f92](https://github.com/mrclrchtr/supi/commit/45a4f929c388110593e2f32ce86e0887c26d2644)), closes [#415](https://github.com/mrclrchtr/supi/issues/415)
* **skills:** relax research output requirements ([3d863ac](https://github.com/mrclrchtr/supi/commit/3d863accd2bddf19ae825dc6e06a10ce0c58dee0))

## [7.1.0](https://github.com/mrclrchtr/supi/compare/v7.0.1...v7.1.0) (2026-09-16)


### Features

* **supi-agent:** enhance descriptions for clarity and specificity ([ae5eabe](https://github.com/mrclrchtr/supi/commit/ae5eabe5715db38721079ecebbf606f2782304d4))
* **supi-agent:** update toolDescription for clarity ([0236db2](https://github.com/mrclrchtr/supi/commit/0236db246d5291cfe606665bfde47f7ff83353a7))
* **supi-review:** update toolDescription for clarity ([509bec8](https://github.com/mrclrchtr/supi/commit/509bec829897ed33ea1c453ef6d2efa7da422e5c))

## [7.0.1](https://github.com/mrclrchtr/supi/compare/v7.0.0...v7.0.1) (2026-09-16)


### Bug Fixes

* **deps:** update dependency hk to v2 ([d8a896a](https://github.com/mrclrchtr/supi/commit/d8a896a78475c829280844ff515d1e7bba975869))
* **deps:** update dependency vitest to v5 ([9561e2b](https://github.com/mrclrchtr/supi/commit/9561e2b639547077e2fa1153ae9df3c57fa7e567))
* **hk:** complete v2 configuration upgrade ([6af8e09](https://github.com/mrclrchtr/supi/commit/6af8e09ce530a0d78e4c4d7e8b94c949fc5bd316))
* **models:** preserve auth-resolved request endpoints ([ad02d71](https://github.com/mrclrchtr/supi/commit/ad02d71bc4e958a448ca83e7ca3dbd3a4c34ed22)), closes [#410](https://github.com/mrclrchtr/supi/issues/410)
* **test:** remove Vitest config warnings ([820e593](https://github.com/mrclrchtr/supi/commit/820e593e1ebf2d21f851ca599f888520c69ec22e))
* **tree-sitter:** migrate benchmarks to Vitest 5 ([c35a36e](https://github.com/mrclrchtr/supi/commit/c35a36ed6c5caf2ae275bf7cdab89b0bc43bf90e))

## [7.0.0](https://github.com/mrclrchtr/supi/compare/v6.4.0...v7.0.0) (2026-09-16)


### ⚠ BREAKING CHANGES

* **code-intelligence:** Automatic bulk tracking uses skipped instead of unsupported in outcome kinds and source-tracking report fields.

### Features

* **prompt-suggestions:** record quiet suggestion skip paths ([08caa65](https://github.com/mrclrchtr/supi/commit/08caa652e837841f4e1d37d26da04175a8b8919b))
* **supi-agent:** embed steering input in agents overlay ([4361425](https://github.com/mrclrchtr/supi/commit/4361425e1dc962c989218b5cda1a6e19b0281511))
* **supi-agent:** show the effective model in the agent run row ([957dab2](https://github.com/mrclrchtr/supi/commit/957dab298f7c523eb7982455fd4351a6ea0fabf6))
* **supi-antigravity:** animate readiness indicator ([56dad9a](https://github.com/mrclrchtr/supi/commit/56dad9a9b9a5d63bec04714c9616fbf73c5c8657))
* **supi-antigravity:** place ready icon beside lsp status ([ae1eba0](https://github.com/mrclrchtr/supi/commit/ae1eba0c20e075a0de5d55740f92ed0b2a7736ff))
* **supi-antigravity:** show ready status in footer ([030ec7d](https://github.com/mrclrchtr/supi/commit/030ec7d8154807cdde507df79f2899e5f6c51114))
* **tools:** clarify delegation tool selection ([20cfe75](https://github.com/mrclrchtr/supi/commit/20cfe75a595ce49d6797c288b527ddb5f6d9e5d4))
* **tools:** clarify tool guidance ([a2e407e](https://github.com/mrclrchtr/supi/commit/a2e407ec7402db571ffaced788345a0d43c6bbd6))


### Bug Fixes

* **code-intelligence:** complete graph and transcript follow-ups ([6b16c49](https://github.com/mrclrchtr/supi/commit/6b16c499cc19cb44041323e9d9d7afb7898d20dc))
* **code-intelligence:** complete graph output follow-ups ([87247e9](https://github.com/mrclrchtr/supi/commit/87247e9711f2b4cb754562de58238544f4eb806c))
* **code-intelligence:** distinguish maintenance and result scope ([a39a854](https://github.com/mrclrchtr/supi/commit/a39a8545b37cc50a651bfe6cdd68e2577ed08a07))
* **code-intelligence:** preserve call sites and remove duplicate output ([ae50123](https://github.com/mrclrchtr/supi/commit/ae50123d0a1b2fb2da4eebece1a368f3e3740d30))
* **code-intelligence:** report skipped source tracking ([28f4f7f](https://github.com/mrclrchtr/supi/commit/28f4f7fb62b55ed24f85de6445a43d04e067340d))
* **deps:** lock file maintenance ([280531f](https://github.com/mrclrchtr/supi/commit/280531f3fca7696d150ea3fd504807f58bcbd757))
* **deps:** update dependency @biomejs/biome to v2.5.13 ([ea613eb](https://github.com/mrclrchtr/supi/commit/ea613eb83859ad71fb0343c5530a2add6abe2232))
* **deps:** update dependency @types/node to v25.9.6 ([d21caac](https://github.com/mrclrchtr/supi/commit/d21caacee4ea183fd8cf891fe0635f8437a69ea9))
* **deps:** update dependency ignore to v7.0.9 ([1afd124](https://github.com/mrclrchtr/supi/commit/1afd124ff93400aa71d6f98994cd4f194d9d8835))
* **deps:** update dependency typebox to v1.3.28 ([41536b2](https://github.com/mrclrchtr/supi/commit/41536b2211db13c40ab1558fecd1b669124ee0d1))
* **deps:** update dependency typebox to v1.3.29 ([6724ac3](https://github.com/mrclrchtr/supi/commit/6724ac39f12afd2d22d57a660d3c2f5d099a44ff))
* **deps:** update dependency typebox to v1.3.30 ([33e4e9b](https://github.com/mrclrchtr/supi/commit/33e4e9bb536a5f2976ea0591aa87e39a26b3264a))
* **deps:** update pnpm to v12.4.0 ([a6f373d](https://github.com/mrclrchtr/supi/commit/a6f373df8e2dac42f1e8e9c85b0227eae4726d1b))
* **deps:** update pnpm to v12.4.1 ([84caf0f](https://github.com/mrclrchtr/supi/commit/84caf0fecd62e95a64f58346918c58e848871ddf))
* **lsp:** confirm diagnostics through request adapters ([35ec9a6](https://github.com/mrclrchtr/supi/commit/35ec9a67d69bcc413bec3b566f346e5d37cca3bd)), closes [#407](https://github.com/mrclrchtr/supi/issues/407)
* **lsp:** make diagnostic config filtering language-aware ([c4e4aae](https://github.com/mrclrchtr/supi/commit/c4e4aaeba136648c565de66420615bfee54cfe95))
* **lsp:** refresh diagnostics without source changes ([a1bad1f](https://github.com/mrclrchtr/supi/commit/a1bad1fe2172f40b26af8f731a5a73d234fd9e1e))
* **lsp:** retry failed routes during explicit health refresh ([96eb746](https://github.com/mrclrchtr/supi/commit/96eb746098f8c1c56f222d2b8fd77a95f644ef52))
* **lsp:** retry input synchronization after document enrollment ([7ecb94f](https://github.com/mrclrchtr/supi/commit/7ecb94f2453d3886666f8ae6eea50c997dc5e312))
* **lsp:** synchronize route inputs before semantic requests ([5311cff](https://github.com/mrclrchtr/supi/commit/5311cffb8af6ef7a3eb2dc89043b4c85d4972bf9))
* **models:** preserve provider authority and cache routing ([e0e14bb](https://github.com/mrclrchtr/supi/commit/e0e14bb8f58c8bb2541763c568aa759372900f41)), closes [#402](https://github.com/mrclrchtr/supi/issues/402)
* **prompt-suggestions:** classify safe provider failures ([2dc0c6a](https://github.com/mrclrchtr/supi/commit/2dc0c6abbe582c81eb4ed2b50c1f8beae93a4733)), closes [#402](https://github.com/mrclrchtr/supi/issues/402)
* **supi-antigravity:** root the tool schema in an object ([7f1ebc1](https://github.com/mrclrchtr/supi/commit/7f1ebc1e457126a363961161668be790f6d9723e))


### Performance Improvements

* **supi-antigravity:** avoid blocking startup discovery ([d605d93](https://github.com/mrclrchtr/supi/commit/d605d93a8e40f792cc26e26d09c101fec3510ccc))

## [6.4.0](https://github.com/mrclrchtr/supi/compare/v6.3.1...v6.4.0) (2026-09-08)


### Features

* **antigravity:** add bounded consultation tool ([b846d83](https://github.com/mrclrchtr/supi/commit/b846d837b18c6c6ed8862994130a52c101693929))
* **lsp:** bound broad source tracking ([2056bed](https://github.com/mrclrchtr/supi/commit/2056bed25264c1b1b060b894d91bbc2ce1d3fd86)), closes [#370](https://github.com/mrclrchtr/supi/issues/370)


### Bug Fixes

* **antigravity:** avoid macOS keychain prompts ([3cc61b8](https://github.com/mrclrchtr/supi/commit/3cc61b8eb7d7b4badc5adddc375dabaabda5453a))
* **antigravity:** support live agy workspace runs ([19878e9](https://github.com/mrclrchtr/supi/commit/19878e9f0c4ee9c4fefb40ad81195f8535a938ba))
* **ci:** pin npm publication to the release commit ([f8c9f66](https://github.com/mrclrchtr/supi/commit/f8c9f663e99eb3cce527f4812e74534c33cf1a94)), closes [#396](https://github.com/mrclrchtr/supi/issues/396)
* **deps:** lock file maintenance ([a77486c](https://github.com/mrclrchtr/supi/commit/a77486c2b4239e38805a2fa6361992f103b57aaa))
* **deps:** update pnpm to v12.3.2 ([345e68f](https://github.com/mrclrchtr/supi/commit/345e68f501d0700fd4097ef7e0398337745453ae))
* **deps:** update pnpm to v12.3.4 ([82ef949](https://github.com/mrclrchtr/supi/commit/82ef949abb4494dd07c3ab3ab17ab82f3185fa1c))

## [6.3.1](https://github.com/mrclrchtr/supi/compare/v6.3.0...v6.3.1) (2026-09-06)


### Bug Fixes

* **deps:** update dependency @biomejs/biome to v2.5.12 ([21190f7](https://github.com/mrclrchtr/supi/commit/21190f72a6bd3df5d011bf6ec70a738feef59a89))
* **deps:** update dependency hk to v1.58.1 ([dd20ee8](https://github.com/mrclrchtr/supi/commit/dd20ee8db20ab3a87dd460382cafab305730445c))
* **deps:** update dependency typebox to v1.3.24 ([ba45be1](https://github.com/mrclrchtr/supi/commit/ba45be15f68f33f2dfa5a24d150609a1d507f1ef))
* **deps:** update dependency typebox to v1.3.25 ([5a2b2b5](https://github.com/mrclrchtr/supi/commit/5a2b2b5ac86133380d2804fcb0a5ebffa4802e3f))
* **deps:** update pnpm/action-setup action to v6.1.0 ([8074727](https://github.com/mrclrchtr/supi/commit/8074727518e0d0924ffcdcf09b59cd3c19d2512a))

## [6.3.0](https://github.com/mrclrchtr/supi/compare/v6.2.0...v6.3.0) (2026-09-03)


### Features

* **agent:** improve run result rendering ([821059e](https://github.com/mrclrchtr/supi/commit/821059e218d657ce1db0dec743c3bf6b993820f3))
* **lsp:** explain process-crash refresh outcomes ([#368](https://github.com/mrclrchtr/supi/issues/368)) ([3df7f5e](https://github.com/mrclrchtr/supi/commit/3df7f5e299acb801cb6403f969b6260a62022ca6))
* **review:** record reasoning usage in debug summaries ([23872da](https://github.com/mrclrchtr/supi/commit/23872da5ef19a83ad654e71365192a4c92df25d9))
* **skills:** group catalog by source ([412b6b3](https://github.com/mrclrchtr/supi/commit/412b6b343162337bed9acb4144c2b19875a28dc9))
* **tree-sitter:** improve WASM maintenance scripts ([c4937f8](https://github.com/mrclrchtr/supi/commit/c4937f8ce00dd6ac72e8e913cbba5c39bac5a587))


### Bug Fixes

* **deps:** update dependency ignore to v7.0.7 ([4f0aaea](https://github.com/mrclrchtr/supi/commit/4f0aaea3938d54d525ea77511273c3acfe2cee3a))
* **deps:** update dependency ignore to v7.0.8 ([f5152fc](https://github.com/mrclrchtr/supi/commit/f5152fc76eed5b49502f8f9426aafd44081be725))
* **deps:** update dependency tree-sitter-cli to v0.27.0 ([a270c94](https://github.com/mrclrchtr/supi/commit/a270c9489684ab0e35257d7fa3c613adba850fda))
* **deps:** update dependency typebox to v1.3.23 ([adc6331](https://github.com/mrclrchtr/supi/commit/adc6331ed78e2616e37b03548af54b639412bb87))
* **deps:** update dependency web-tree-sitter to v0.27.0 ([07e708f](https://github.com/mrclrchtr/supi/commit/07e708f0bee36824482934801c150efd887752f7))
* **lsp:** close automatic path policy gaps ([30a40b4](https://github.com/mrclrchtr/supi/commit/30a40b42cd267cdb023f62c13253f12808ec1b61))
* **skills:** hide project-local skills from catalog ([60dac81](https://github.com/mrclrchtr/supi/commit/60dac811abd2760ca26ed93f53a60ed935dc620d))

## [6.2.0](https://github.com/mrclrchtr/supi/compare/v6.1.0...v6.2.0) (2026-09-01)


### Features

* **code-health:** separate process-crash recovery results ([6d77031](https://github.com/mrclrchtr/supi/commit/6d770316551ae67071d9bf38efe56e69a309ac58))
* **lsp:** unify automatic workspace path policy ([3420dca](https://github.com/mrclrchtr/supi/commit/3420dca07832c2fa668a5b842ddffc5c23186dbe))
* **review:** configure thinking levels ([e191c39](https://github.com/mrclrchtr/supi/commit/e191c3998dc6d98b726d8ab884920e035240df28))


### Bug Fixes

* **code-health:** clarify file readiness status ([a730b24](https://github.com/mrclrchtr/supi/commit/a730b246917ed592c0d49b77fcc9aa4316086c05))
* **deps:** update pnpm to v11.25.0 ([d33d27a](https://github.com/mrclrchtr/supi/commit/d33d27a4d23ba69cfd2d46ab6660e35934e0d6b6))
* **lsp:** improve runtime safety and simplify surfaces ([30dfd04](https://github.com/mrclrchtr/supi/commit/30dfd047df357ff0c354c594ce923142348d76c9))
* **lsp:** preserve failed process-crash recovery results ([1166d08](https://github.com/mrclrchtr/supi/commit/1166d08df5560823e29195677e746271e682fca3))
* **tree-sitter:** improve structural accuracy and runtime safety ([6135b9a](https://github.com/mrclrchtr/supi/commit/6135b9a07c9f931e391dc56172e89fc89e998689))

## [6.1.0](https://github.com/mrclrchtr/supi/compare/v6.0.1...v6.1.0) (2026-08-31)


### Features

* **lsp:** recover crashed routes on file operations ([6803c4f](https://github.com/mrclrchtr/supi/commit/6803c4f9d69bd3551fed8581491595f850f14760))
* **lsp:** recover routes for workspace demand ([56c5ce3](https://github.com/mrclrchtr/supi/commit/56c5ce358bebb3e5c100be7c8b32ba3616755eef))


### Bug Fixes

* **deps:** lock file maintenance ([e5b4d66](https://github.com/mrclrchtr/supi/commit/e5b4d66db7bc25c0f98ef53b1b7e4214f161b549))
* **deps:** update dependency @biomejs/biome to v2.5.11 ([b3b37e5](https://github.com/mrclrchtr/supi/commit/b3b37e597490265826e47ac3c5db57e3690754ac))
* **deps:** update dependency hk to v1.57.0 ([dac5c91](https://github.com/mrclrchtr/supi/commit/dac5c91981d5d6886e430f12c73da13f619c0466))
* **deps:** update dependency tree-sitter-cli to v0.26.13 ([7aff464](https://github.com/mrclrchtr/supi/commit/7aff464b521218bf94c0ddfeac652b10d6b1dab2))
* **deps:** update dependency vscode-languageserver-types to v3.18.3 ([f14e023](https://github.com/mrclrchtr/supi/commit/f14e02321e1a7cc2869710d855a4951530d2521c))
* **lsp:** retain state after second process crash ([ad699d9](https://github.com/mrclrchtr/supi/commit/ad699d997584d56f973496c4d6d7591adb9c591e))
* **skills:** correct commit skill license ([8306ee0](https://github.com/mrclrchtr/supi/commit/8306ee07a5c5cfaf4a5c460127c3cb2f61335f41))
* **skills:** sync maintained skill patches ([649b845](https://github.com/mrclrchtr/supi/commit/649b8457a1b7ef15e10e6c7ba6048d9e2045a8aa))

## [6.0.1](https://github.com/mrclrchtr/supi/compare/v6.0.0...v6.0.1) (2026-08-28)


### Bug Fixes

* **deps:** update dependency typebox to v1.3.17 ([ba68b9d](https://github.com/mrclrchtr/supi/commit/ba68b9ddd5229ab13ca67c3868195c7d9bc0baf3))
* **deps:** update dependency typebox to v1.3.18 ([7da74dd](https://github.com/mrclrchtr/supi/commit/7da74dd3d1cf47f9775ce57ca16a73b9719d8b3d))
* **deps:** update dependency typebox to v1.3.19 ([ab236a4](https://github.com/mrclrchtr/supi/commit/ab236a407bb934f73f88a89723af23492e499484))
* **deps:** update dependency web-tree-sitter to v0.26.13 ([018d793](https://github.com/mrclrchtr/supi/commit/018d79369c03e74d6c726282fcf20171836c67c0))
* **deps:** update dependency web-tree-sitter to v0.26.13 ([d57096b](https://github.com/mrclrchtr/supi/commit/d57096b0fa6e40855ac33102bd2d215e1d337431))
* **deps:** update pnpm to v11.23.0 ([68d42fc](https://github.com/mrclrchtr/supi/commit/68d42fc75891d1ded33db41c0023811b97e79621))
* **deps:** update pnpm to v11.24.0 ([578d7b6](https://github.com/mrclrchtr/supi/commit/578d7b6f12cf839d1e47a5d2117afd347fa5576a))

## [6.0.0](https://github.com/mrclrchtr/supi/compare/v5.0.0...v6.0.0) (2026-08-25)


### ⚠ BREAKING CHANGES

* **review:** use explicit target source objects
* seven agent tools are renamed. Settings, agent profiles, scripts, or prompts that reference the old names must use debug, context_report, cache_forensics, agent_run, review_run, review_output, and review_audit instead.

### Features

* **code-intelligence:** include one-line manifest descriptions in the overview ([a2178c3](https://github.com/mrclrchtr/supi/commit/a2178c3095c3467d593e908e3e8a9a1fd6926fbe))
* **code-intelligence:** render tsconfig scope verdict in file-scope health output ([7c807ba](https://github.com/mrclrchtr/supi/commit/7c807ba146a351d14b809e949962065ead8d9291))
* **code-intelligence:** scope first-turn overview and drop unconditional next-query advice ([c8d6c38](https://github.com/mrclrchtr/supi/commit/c8d6c380b00660eae9829a030af8064da494cfa6))
* **debug:** expand supi-tooling-retro evidence and failure capture ([0083f9a](https://github.com/mrclrchtr/supi/commit/0083f9a32dd1756af04b39be2fe65bb36d9e6a9e))
* **lsp,code-intelligence:** discover new files on refresh and surface tsconfig scope decisions ([8e2e27c](https://github.com/mrclrchtr/supi/commit/8e2e27c476473b518e98d434a222b8f8b46cfce6))
* **lsp:** improve server handshake and incremental sync ([87ea23c](https://github.com/mrclrchtr/supi/commit/87ea23c536503be332a8cb2fe1b3556c8e17de74))
* **review:** use explicit target source objects ([25306c1](https://github.com/mrclrchtr/supi/commit/25306c16adda6dd5fc711023f724e84e72dcfb24))
* **skills:** add skill for writing commit messages ([aa632b0](https://github.com/mrclrchtr/supi/commit/aa632b06c52fa1abe5fa4c373f306b77f7ca42e5))


### Bug Fixes

* address review findings on result ownership and tool layout ([de4cd79](https://github.com/mrclrchtr/supi/commit/de4cd79138bbd070ad3830b57fdf668256cb7aec))
* **ask-user:** raise form height budget and fix scroll hints ([07ad301](https://github.com/mrclrchtr/supi/commit/07ad3013907cb779a08e60c753cd4a4c769acf8f))
* **ask-user:** register ask_user only in TUI sessions ([4bb63fa](https://github.com/mrclrchtr/supi/commit/4bb63fa7ee4f2d2e9c2e08f51a757d2b332401e0))
* **code-intelligence:** clarify semantic readiness timeouts ([62f2a8f](https://github.com/mrclrchtr/supi/commit/62f2a8f860d7f9c5e35b42f41909ad8e22e78433))
* **code-intelligence:** make the overview budget warning visible ([2d14eab](https://github.com/mrclrchtr/supi/commit/2d14eab64764e6526cc823656924b17e9bcedc0c))
* **code-intelligence:** remove wall-clock race from deterministic deadline tests ([d910fdf](https://github.com/mrclrchtr/supi/commit/d910fdfa9e73877101450e4b4455b68624715158))
* **code-intelligence:** reuse maintenance refresh in health recovery ([924a77f](https://github.com/mrclrchtr/supi/commit/924a77f9192d3ae023580729409220d6d86052e5))
* **deps:** lock file maintenance ([a698991](https://github.com/mrclrchtr/supi/commit/a6989911d63f717a882f8f6252c6065cd3cabea2))
* **deps:** lock file maintenance ([9c6c419](https://github.com/mrclrchtr/supi/commit/9c6c41946f375cb2649398f223e7ad47df6469f6))
* **deps:** update commitlint monorepo to v21.2.2 ([eb9d87f](https://github.com/mrclrchtr/supi/commit/eb9d87f10259fffde6319798e09e54067db761ba))
* **deps:** update dependency @biomejs/biome to v2.5.10 ([5e46ef4](https://github.com/mrclrchtr/supi/commit/5e46ef453c089135987fd2903209780b3236b6e8))
* **deps:** update dependency @biomejs/biome to v2.5.9 ([d448be3](https://github.com/mrclrchtr/supi/commit/d448be3e7674d73acfe347b8d14a252fbc37f6d3))
* **deps:** update dependency hk to v1.56.0 ([b10a460](https://github.com/mrclrchtr/supi/commit/b10a4600e0cbc174e5200e90c74edcd1268ac311))
* **deps:** update dependency hk to v1.56.1 ([edefd14](https://github.com/mrclrchtr/supi/commit/edefd147de416a306a09e015def9062a72ec0a3b))
* **deps:** update dependency typebox to v1.3.13 ([8775038](https://github.com/mrclrchtr/supi/commit/8775038beff6e31d21031230e713763dc049862b))
* **deps:** update dependency typebox to v1.3.15 ([dae1eba](https://github.com/mrclrchtr/supi/commit/dae1ebab42add3c7b1a4cad64220f28583f2bf1b))
* **deps:** update dependency typebox to v1.3.16 ([294f6c4](https://github.com/mrclrchtr/supi/commit/294f6c4fbf3800fc0cb1657a1e37052726309b4a))
* **deps:** update dependency typescript-language-server to v6 ([e38bd45](https://github.com/mrclrchtr/supi/commit/e38bd457d001b532ac2a271256b3527984fc2f1c))
* **deps:** update dependency vitest to v4.1.11 ([74921d1](https://github.com/mrclrchtr/supi/commit/74921d1f8049d46b36ec393e13920f14a5ad382d))
* **deps:** update pnpm to v11.22.0 ([c2bfb64](https://github.com/mrclrchtr/supi/commit/c2bfb64863e0e269be006ff08dff72cfbab085b5))
* **lsp:** extend push diagnostic reopen wait ([3a9dcaf](https://github.com/mrclrchtr/supi/commit/3a9dcafb6dd601f7973d73170101080af45818a7))
* **lsp:** handle server-requested diagnostic refresh ([4718d66](https://github.com/mrclrchtr/supi/commit/4718d66a16fb07dd804cd15ad19af10c5bdce574))
* **lsp:** include every tracked document in scope-decision telemetry ([197c3d5](https://github.com/mrclrchtr/supi/commit/197c3d51d9d647615db13997ab51fec219ca7e49))
* **lsp:** include files created after the first tsconfig parse on case-insensitive filesystems ([8288eaf](https://github.com/mrclrchtr/supi/commit/8288eaffd26faf184a6af2bda58545736397603e))
* **lsp:** invalidate cached tsconfig extends dependents ([ce3a24b](https://github.com/mrclrchtr/supi/commit/ce3a24bf3018082f045bde62a531d520c74905a6))
* **lsp:** keep code_health diagnostics coherent ([ba95f06](https://github.com/mrclrchtr/supi/commit/ba95f06673dac163632ad0c6807dd56c7545007c))
* **lsp:** rename reopen timing phase and bound server identity ([c8a4f42](https://github.com/mrclrchtr/supi/commit/c8a4f4230a4bec45e14472080fb596b6edf18ea3))
* **lsp:** require push diagnostic republishing ([bba9811](https://github.com/mrclrchtr/supi/commit/bba9811342b1f2417dac0b7dd03b3fad0080f1b7))
* **lsp:** retain unchanged documents in push refresh ([53254cc](https://github.com/mrclrchtr/supi/commit/53254cc37420fd02d1894d9fd2db3383bfc56b64))
* **lsp:** reuse current push diagnostic evidence ([63d280c](https://github.com/mrclrchtr/supi/commit/63d280cca4864d7af8387f4379fb8913435a026a))
* **lsp:** strengthen diagnostic evidence handling ([44dd1bd](https://github.com/mrclrchtr/supi/commit/44dd1bde5857911b5f44943f1ef2ef03abb170cd))
* **lsp:** tighten tsconfig extends cache coverage ([f15642c](https://github.com/mrclrchtr/supi/commit/f15642cc848cae7cdfea189b8ada6c1591cb7700))
* **orientation:** reduce instruction revision noise ([f655ffc](https://github.com/mrclrchtr/supi/commit/f655ffcd9eec916fcece3a70b1c03b4f93065eb7))
* **review:** break schema cycle that corrupted review_output parameters ([46e3503](https://github.com/mrclrchtr/supi/commit/46e3503674a4e3e7fa2f14971659a9bf1f26704f))
* **skill-patches:** generate canonical patch text ([106612b](https://github.com/mrclrchtr/supi/commit/106612b6b063580408960509e078ab1d11ea93fe))
* **skills:** include commit skill in generated mirror ([957a823](https://github.com/mrclrchtr/supi/commit/957a823057306901a59962e61675820f682aec31))
* **supi-review:** make clean reviews pass and paths placement explicit ([886e81e](https://github.com/mrclrchtr/supi/commit/886e81e1069ffe3848acea010a561f2b43770bb3))
* **web:** break spec/execute cycle in web_fetch_md ([8c20599](https://github.com/mrclrchtr/supi/commit/8c2059926b9450ed0b4e455f86964e5e3822b3fc))


### Code Refactoring

* drop supi_ prefix from tool names and add naming rules ([4f88da0](https://github.com/mrclrchtr/supi/commit/4f88da0497539ba1c9c14786f78149b3d574913f))

## [5.0.0](https://github.com/mrclrchtr/supi/compare/v4.10.0...v5.0.0) (2026-08-15)


### ⚠ BREAKING CHANGES

* **supi-review:** unify exact-target review flow
* **supi-agent-runtime:** @mrclrchtr/supi-agent-runtime/api no longer exports internal builders, collectors, limits, grace constants, or sanitizers. The package-root barrel is removed.

### Features

* **agent:** bound the aggregate delegation result ([cde1008](https://github.com/mrclrchtr/supi/commit/cde10082ccc22e5c6609daee51e9d9541c89ce2b))
* **cache:** bound forensics output with a summary envelope ([6f1fd68](https://github.com/mrclrchtr/supi/commit/6f1fd68a6bfc6ab2b589300cb5150d651d930ed7))
* **code-intelligence:** propagate tool signal and deadline through workflows ([caeb4d3](https://github.com/mrclrchtr/supi/commit/caeb4d38959a08383b05ef320623e2360d47a675))
* **code-runtime:** expand providers with request control ([df26327](https://github.com/mrclrchtr/supi/commit/df263271430bf3bfa1431db7d1060c0064ca7894))
* **debug:** correlate public code operations ([4e46368](https://github.com/mrclrchtr/supi/commit/4e46368d6a8a19aa24f63d1a65bb49592d6dc8a1))
* **debug:** ship supi-tooling-retro as installable prompt template ([24dfb43](https://github.com/mrclrchtr/supi/commit/24dfb43514801b1a50a627a9d5c12cc73f5816b2))
* gate agent-facing tools behind per-package settings ([fd192d4](https://github.com/mrclrchtr/supi/commit/fd192d463e400ece14eb87f5596092ed993e04ac))
* **lsp:** cancel diagnostic recovery mid-pass ([d3409d2](https://github.com/mrclrchtr/supi/commit/d3409d2a47e90e39a0aeb68522a7e27630543a40))
* **lsp:** cancel semantic requests, readiness, and diagnostic waits ([07fa4cb](https://github.com/mrclrchtr/supi/commit/07fa4cb24d9b357a8b3a74c4e5bac233c487cc86))
* **lsp:** expand LSP debug telemetry identity ([96503f1](https://github.com/mrclrchtr/supi/commit/96503f1b7325ed37b6fe56004d513987e0e0847d))
* **lsp:** publish lifecycle transitions ([ccad1da](https://github.com/mrclrchtr/supi/commit/ccad1da203dda2ca05a886d3c5be2ec0dd9b8976)), closes [#312](https://github.com/mrclrchtr/supi/issues/312)
* **lsp:** recover push-only diagnostics after invalidation ([e7871a3](https://github.com/mrclrchtr/supi/commit/e7871a3f36d5a3a5ab2585ca22b907a85519fbd6))
* **lsp:** track exact diagnostic evidence coverage ([892cb1f](https://github.com/mrclrchtr/supi/commit/892cb1f9aaf57360a7d30f5be1ac3ed34c843cd1))
* **settings:** apply Agent and Review settings without reload ([4b8d29c](https://github.com/mrclrchtr/supi/commit/4b8d29cdd6894e7a1a2dbb83b29ba9ea4ed35d7a))
* **settings:** group Agent Profile settings ([69d575a](https://github.com/mrclrchtr/supi/commit/69d575a4c87fdb6425833afa2c7a62e31f15c5b3))
* **skills:** improve model invocation config schema ([45b75a4](https://github.com/mrclrchtr/supi/commit/45b75a4235ab8cf213554e3cd55791e1371ae904))
* **supi-agent-runtime:** extract neutral Agent Run lifecycle ([d45ec38](https://github.com/mrclrchtr/supi/commit/d45ec38bb3b9aacad380f90e8629d24323a6e8f9))
* **supi-agent:** add Agent Runs overlay ([ec0fd9e](https://github.com/mrclrchtr/supi/commit/ec0fd9e29c357dca29a6ecd884aeff2ac7654471)), closes [#271](https://github.com/mrclrchtr/supi/issues/271)
* **supi-agent:** add foreground delegation tool with bounded rendering ([cd3c968](https://github.com/mrclrchtr/supi/commit/cd3c9689a538658a6cbffab75f8fa2e6c72ffa70))
* **supi-agent:** add profile overlays and settings ([28c6148](https://github.com/mrclrchtr/supi/commit/28c61483db93740e6aa0eba76ef9494d68723ba0))
* **supi-agent:** record Agent Run timing telemetry ([33e2e0d](https://github.com/mrclrchtr/supi/commit/33e2e0da2ec94d61df7251df55a7a7e7776b5c96))
* **supi-agents:** add profile catalogue and resource policy ([f2cf9a5](https://github.com/mrclrchtr/supi/commit/f2cf9a522c4b3bdabe37c6ce93b70c9902d8f9a4))
* **supi-agent:** show field-level profile provenance in /agents ([f138714](https://github.com/mrclrchtr/supi/commit/f138714a6639af0c807b3f417f711a1b821c3b95))
* **supi-review:** add replay outline navigation ([b747863](https://github.com/mrclrchtr/supi/commit/b747863542b6e104f60cd14b3ebc86c43227deb1))
* **supi-review:** gate fixing policies on finding applicability ([7674c6e](https://github.com/mrclrchtr/supi/commit/7674c6ed698e07efbcbdcd14f8c27b268460873a))
* **supi-review:** recover structured reviewer submissions ([42984fa](https://github.com/mrclrchtr/supi/commit/42984fa6a401ef212c521a08c8d290720e9c38d6))
* **supi-review:** unify exact-target review flow ([c1c7063](https://github.com/mrclrchtr/supi/commit/c1c7063af696e6dfa4e57dd2f0abc937a693e10f))
* **tree-sitter:** cancel structural operations ([71a4ff2](https://github.com/mrclrchtr/supi/commit/71a4ff2ea0399589b563b26b83bc45ec15a3fee9))
* **tree-sitter:** isolate structural work in a worker ([0f5197b](https://github.com/mrclrchtr/supi/commit/0f5197bbabb5c7176f5331ede49e1e92a16c2bd1))
* **tree-sitter:** reuse parsed files and queries ([0d2bad7](https://github.com/mrclrchtr/supi/commit/0d2bad72c8e97987cd862f5869923ea65b0ec4e1)), closes [#310](https://github.com/mrclrchtr/supi/issues/310)


### Bug Fixes

* **ask-user:** scroll overflowing decision forms ([e545b56](https://github.com/mrclrchtr/supi/commit/e545b564e71590c7966143b7de7dee485904aef7))
* **code-intelligence:** clarify provider evidence ([06ac04f](https://github.com/mrclrchtr/supi/commit/06ac04fbac2f2eb82eecaf5c132486f645f095bc))
* **code-intelligence:** constrain semantic mutation roots ([2e07ece](https://github.com/mrclrchtr/supi/commit/2e07ece391c32d6d479790f764980684f444ae52)), closes [#305](https://github.com/mrclrchtr/supi/issues/305)
* **code-intelligence:** improve tool transcript rendering ([0a893a3](https://github.com/mrclrchtr/supi/commit/0a893a3b052bf6d469424e75989c6595847f28c6))
* **code-intelligence:** normalize semantic edits fail closed ([46d5bc5](https://github.com/mrclrchtr/supi/commit/46d5bc5d8ee6d0ab5428814a26a898afce4e8502)), closes [#304](https://github.com/mrclrchtr/supi/issues/304)
* **debug:** render and bound debug tool output ([411fb49](https://github.com/mrclrchtr/supi/commit/411fb492ac68508f5d7c4dbaba375448fedb1acf))
* **deps:** refresh rebased lockfile ([96aa6d6](https://github.com/mrclrchtr/supi/commit/96aa6d63c7cfb4aac1609892e71f67a024bbcc4f))
* **deps:** update dependency @biomejs/biome to v2.5.8 ([1c50a4e](https://github.com/mrclrchtr/supi/commit/1c50a4e352fcbb7e66bd63d1ece83b67c95afd6a))
* **deps:** update dependency typebox to v1.3.12 ([ce4e64a](https://github.com/mrclrchtr/supi/commit/ce4e64a2bfb2094c27601d3b70f8a9c2856426f5))
* **lsp:** confirm push-only diagnostic evidence without restarting clients ([14baa17](https://github.com/mrclrchtr/supi/commit/14baa178827784a7282feb60b85b3a0610358f0f))
* **lsp:** correct conditional pull-diagnostic configuration ([4b4cd8e](https://github.com/mrclrchtr/supi/commit/4b4cd8eafbc5a8c31aabad6d906bb05ab5118e31)), closes [#321](https://github.com/mrclrchtr/supi/issues/321)
* **lsp:** model work-done progress readiness as pending-create ([9064cda](https://github.com/mrclrchtr/supi/commit/9064cda72a491806ff921d4532e9c15bd54afeec))
* **lsp:** preserve diagnostic freshness ([6f7dc42](https://github.com/mrclrchtr/supi/commit/6f7dc42ed41f3d78d5b641d4b1843e25b43463e5))
* **lsp:** require fresh diagnostic evidence ([9c9833a](https://github.com/mrclrchtr/supi/commit/9c9833a0f04834a3ccaf310af9e2e01b65ad2751)), closes [#306](https://github.com/mrclrchtr/supi/issues/306)
* sever terminal callback and history helper references ([368b043](https://github.com/mrclrchtr/supi/commit/368b043f5bee490d1e7837dfc441835f2fdfd98c))
* **supi-agent-runtime:** add the package-root barrel ([ddaec90](https://github.com/mrclrchtr/supi/commit/ddaec90a8d1cf8ab9f72ab7d263a697fe92b6cc5))
* **supi-agent-runtime:** align new package version with workspace release ([41e5234](https://github.com/mrclrchtr/supi/commit/41e5234986004e5e28f7d6c3981100cf58d1781a))
* **supi-agent-runtime:** bound cancellation and completion waits ([e957da9](https://github.com/mrclrchtr/supi/commit/e957da9e4766196f032a47df042632d277712ad9))
* **supi-agent-runtime:** close final diagnostic gaps ([6429147](https://github.com/mrclrchtr/supi/commit/642914797b4ee2470e53ad563cb3436c06359f91))
* **supi-agent-runtime:** close usage and callback isolation gaps ([fcceb74](https://github.com/mrclrchtr/supi/commit/fcceb7459fd4ad2363030c3c3a6d5c51427dc412))
* **supi-agent-runtime:** finish review hardening ([50cea4b](https://github.com/mrclrchtr/supi/commit/50cea4b9657f780afc61a09e869af251a904fd19))
* **supi-agent-runtime:** harden lifecycle teardown and diagnostics ([4ca93df](https://github.com/mrclrchtr/supi/commit/4ca93df03d2d5caf0fa1030831f7a838c52eb2f2))
* **supi-agent-runtime:** harden local child run lifecycle ([4862a0f](https://github.com/mrclrchtr/supi/commit/4862a0fbaa9a59a013a1b6213105988a86294a42))
* **supi-agent-runtime:** preserve PI lifecycle semantics ([574b0ad](https://github.com/mrclrchtr/supi/commit/574b0ad4ff4d5e2c78adf03b21db61db23a4cd35))
* **supi-agent-runtime:** retain reviewer tool-error progress ([f321c6d](https://github.com/mrclrchtr/supi/commit/f321c6d9af7d7fef3871233d4af969cf6ea15506))
* **supi-agent-runtime:** serialize cancellation races safely ([dd48fde](https://github.com/mrclrchtr/supi/commit/dd48fde21ddff5029d8dd5c5a9fd8ec16a833734))
* **supi-agent-runtime:** support nullable Pi headers ([8393c42](https://github.com/mrclrchtr/supi/commit/8393c4223ca460b9d906b458bdc2b5a29871323e))
* **supi-agent-runtime:** tighten redaction and callback boundaries ([ba47029](https://github.com/mrclrchtr/supi/commit/ba47029f18f06f2a313a75e25a658c15364ba25e))
* **supi-agent:** harden Agent Run rendering bounds ([66dc23b](https://github.com/mrclrchtr/supi/commit/66dc23b83b4340bfbeeb48c7b71000d952afa6a3))
* **supi-agent:** keep invalid profiles out of the effective catalogue ([2565f96](https://github.com/mrclrchtr/supi/commit/2565f965fb2652b0e7e7445d4075e70b917173cb))
* **supi-agent:** preserve missing child completion as failure ([b4ac1a5](https://github.com/mrclrchtr/supi/commit/b4ac1a568eda9fad7b0f691e9c2c8a3919a3ab93))
* **supi-agent:** record failed Agent Run diagnostics ([64dca68](https://github.com/mrclrchtr/supi/commit/64dca68dffb211bba6515bb711e40f1e07df7fce))
* **supi-agent:** redact spaced and quoted bash secrets in previews ([3d28817](https://github.com/mrclrchtr/supi/commit/3d288172f48c83ecc56b1b3d7dde741957eedd73))
* **supi-agent:** sharpen Explorer evidence policy ([b94cf1b](https://github.com/mrclrchtr/supi/commit/b94cf1b37259495fccfcae917a561a87873e98b5))
* **supi-agent:** show profile IDs in settings ([ea85e77](https://github.com/mrclrchtr/supi/commit/ea85e77a5d43364f91818dc3cf9f65c82b419433))
* **supi-agent:** store shared context once per Delegation Batch ([cb04d22](https://github.com/mrclrchtr/supi/commit/cb04d222b5faa8a1e85a73312391858c2195bfc8))
* **supi-review:** capture audit replay before run teardown ([3435390](https://github.com/mrclrchtr/supi/commit/3435390da3bfce1095aa6bc89fe18966ebbe4424))
* **supi-review:** defer tool sync until session start ([9e2e193](https://github.com/mrclrchtr/supi/commit/9e2e1939ac492011646b37d43a0082df625741aa))
* **supi-review:** harden exact review flow ([8f9972d](https://github.com/mrclrchtr/supi/commit/8f9972dcedbab23ca8a23de345d40d7dd9148be8))
* **supi-review:** tighten exact review contracts ([0d60de7](https://github.com/mrclrchtr/supi/commit/0d60de73d6daa498031855f6100f4ebb85d266dc))
* **tree-sitter:** fence runtime startup races ([6b0f08c](https://github.com/mrclrchtr/supi/commit/6b0f08c35c3f64a2e04bd4e1e9f3454cdefc55c5))


### Code Refactoring

* **supi-agent-runtime:** narrow public interface ([791e40f](https://github.com/mrclrchtr/supi/commit/791e40f2a0a231d0b40aa19b2e82b3c6e8f0ea05))

## [4.10.0](https://github.com/mrclrchtr/supi/compare/v4.9.0...v4.10.0) (2026-08-12)


### Features

* **code-intelligence:** add substrate performance baselines ([90238b7](https://github.com/mrclrchtr/supi/commit/90238b702ba2c170e5cd9a9f9b8168aea2c3355c)), closes [#302](https://github.com/mrclrchtr/supi/issues/302)
* **skills:** publish adapted skills through skills.sh ([372e0bc](https://github.com/mrclrchtr/supi/commit/372e0bc9684f1610723ccba61b52e40c60e7529f))
* **skills:** use ask_user for grilling rounds ([931c9e4](https://github.com/mrclrchtr/supi/commit/931c9e44384cfbee1db320b3d67cac83d9f70f30))


### Bug Fixes

* **code-intelligence:** follow LSP text-edit rules ([ab4dd5e](https://github.com/mrclrchtr/supi/commit/ab4dd5e5a2d35b456eaa37a434f64440a51c9472)), closes [#303](https://github.com/mrclrchtr/supi/issues/303)
* **deps:** update dependency hk to v1.55.0 ([0e91e67](https://github.com/mrclrchtr/supi/commit/0e91e6781f2a6431a5d1dfa1f4f39f9008b536f0))
* **deps:** update dependency tree-sitter-cli to v0.26.12 ([b9fe9a6](https://github.com/mrclrchtr/supi/commit/b9fe9a6dab34ce905dab77507a632fb4e59cf961))
* **deps:** update dependency web-tree-sitter to v0.26.12 ([bd76fc3](https://github.com/mrclrchtr/supi/commit/bd76fc37d3cdc7422e1cbc35bbe2003a2e6bd455))
* **deps:** update dependency web-tree-sitter to v0.26.12 ([52b9d34](https://github.com/mrclrchtr/supi/commit/52b9d345df1069301d84f48b6b7f70b49c4e7d66))
* **deps:** update pnpm to v11.21.0 ([00a45ff](https://github.com/mrclrchtr/supi/commit/00a45ff72dd4196ff887757c7105c929ffe68ed7))
* **settings:** keep skills section last ([ca765d7](https://github.com/mrclrchtr/supi/commit/ca765d7ea6167e96e824c4f6476b412f6d8c3b8c))
* **settings:** stabilize settings menu height ([6a481e4](https://github.com/mrclrchtr/supi/commit/6a481e48497668681ebc6bdf94e55ca8eee5295a))
* **skills:** sync generated patch hash ([80b2e1b](https://github.com/mrclrchtr/supi/commit/80b2e1b8c0a36b82d83d9c51760f3a01a1a9ffb3))
* **skills:** sync generated patch hash ([3c27c21](https://github.com/mrclrchtr/supi/commit/3c27c21277815bb73d3aaf1c74c5774d73ef9757))
* **tree-sitter:** refresh CLI metadata ([2a7e897](https://github.com/mrclrchtr/supi/commit/2a7e897721a6b7e1d95c970990ce2d2a50ec8fd0))

## [4.9.0](https://github.com/mrclrchtr/supi/compare/v4.8.0...v4.9.0) (2026-08-11)


### Features

* **debug:** add generic operation timing ([2e52016](https://github.com/mrclrchtr/supi/commit/2e52016c6086581cf69ece6e4f9f43896118677b))
* **supi-prompt-suggestions:** accept suggestion with Tab ([ff837d5](https://github.com/mrclrchtr/supi/commit/ff837d5b52a58a1cb1de0215489789465db035ce)), closes [#295](https://github.com/mrclrchtr/supi/issues/295)

## [4.8.0](https://github.com/mrclrchtr/supi/compare/v4.7.0...v4.8.0) (2026-08-10)


### Features

* **prompt-suggestions:** restore suppressed suggestions ([db733b8](https://github.com/mrclrchtr/supi/commit/db733b8d6809ff5f8e021ffeed2d2ae7fc615b2b))
* **settings:** group settings in unified UI ([d925939](https://github.com/mrclrchtr/supi/commit/d925939a6c8c837b100b79ff268986f8f48055cc))
* **skills:** add scoped skill management ([c078a8d](https://github.com/mrclrchtr/supi/commit/c078a8d52bcac396801fb8e83aa8bb0cc4f3c021))


### Bug Fixes

* **ask-user:** wrap mini-box body text ([2c018ae](https://github.com/mrclrchtr/supi/commit/2c018ae154c46bc73f03f7369e5f97d3b676ccd0))
* **deps:** lock file maintenance ([bd7be34](https://github.com/mrclrchtr/supi/commit/bd7be34f77dd61969374dc55a42fae9bccf1f3fe))
* **deps:** update dependency @types/jsdom to v30 ([f81eb14](https://github.com/mrclrchtr/supi/commit/f81eb147056644901742896b6a4e83cd9433897c))
* **deps:** update dependency typebox to v1.3.11 ([0c04150](https://github.com/mrclrchtr/supi/commit/0c041506e1a7f72d0f0b2f62b6d893601fa42f15))
* **deps:** update pi to v0.84.1 ([84bf770](https://github.com/mrclrchtr/supi/commit/84bf770ab35b1c6d64d86dcaeded2724761e0f98))
* **prompt-suggestions:** wrap full ghost suggestions ([81169c1](https://github.com/mrclrchtr/supi/commit/81169c1b173d23b6c7f18c2afab36923c31bf882))
* **skills:** use package name for config section ([5e287e8](https://github.com/mrclrchtr/supi/commit/5e287e8f4e5ec0fb17bdf7f78c3d9699deef15e5))
* **web:** validate fetch timeout range ([8d192e8](https://github.com/mrclrchtr/supi/commit/8d192e808fbe360211b23045f9b6255605a1793e))

## [4.7.0](https://github.com/mrclrchtr/supi/compare/v4.6.0...v4.7.0) (2026-08-07)


### Features

* **supi-review:** add Current-State Audit ([59eedac](https://github.com/mrclrchtr/supi/commit/59eedaca20cf1636b37e02b2acde21dbbc13e7b4))


### Bug Fixes

* comply with biome 2.5.7 useNullishCoalescing rule ([ab2816b](https://github.com/mrclrchtr/supi/commit/ab2816b7e4ca487fbb76cc9cbc02c4ca5fd5c5ec))
* **deps:** lock file maintenance ([f5ffcbc](https://github.com/mrclrchtr/supi/commit/f5ffcbc0348fa5dcdebadbe0f0d88b4004db1aed))
* **deps:** update dependency @biomejs/biome to v2.5.7 ([6686752](https://github.com/mrclrchtr/supi/commit/66867529a0121370df98cec18ab2e188867f26b9))
* **deps:** update dependency hk to v1.54.1 ([d99fc3e](https://github.com/mrclrchtr/supi/commit/d99fc3ed2abd991696cd9be5d57c09a91eb4dee0))
* **prompt-suggestions:** declare pi core packages as peer deps ([c95d177](https://github.com/mrclrchtr/supi/commit/c95d1779b697647877e760c79fbbe2059bfa310e)), closes [#282](https://github.com/mrclrchtr/supi/issues/282)

## [4.6.0](https://github.com/mrclrchtr/supi/compare/v4.5.1...v4.6.0) (2026-08-04)


### Features

* **supi-debug:** inspect persisted session events ([baeba47](https://github.com/mrclrchtr/supi/commit/baeba476337cffa4b1049b51c422a9340aa87d0e))

## [4.5.1](https://github.com/mrclrchtr/supi/compare/v4.5.0...v4.5.1) (2026-08-04)


### Bug Fixes

* **deps:** lock file maintenance ([76f8af2](https://github.com/mrclrchtr/supi/commit/76f8af2f6ac760fbf02b88c01817e494d2ad1fd0))

## [4.5.0](https://github.com/mrclrchtr/supi/compare/v4.4.0...v4.5.0) (2026-08-04)


### Features

* **supi-review:** prefer managed reviews ([6516145](https://github.com/mrclrchtr/supi/commit/6516145be9cb6bb37c7d7a3b133665b2ca86f29a))


### Bug Fixes

* **deps:** lock file maintenance ([a6bfbfb](https://github.com/mrclrchtr/supi/commit/a6bfbfb628ba009bb98b8f01c3d0f173202d5536))
* **deps:** lock file maintenance ([803a963](https://github.com/mrclrchtr/supi/commit/803a96366a16851a6c27b384cb6241cefbc18239))
* **deps:** update dependency @biomejs/biome to v2.5.6 ([068972c](https://github.com/mrclrchtr/supi/commit/068972cfd1dfaf9cdf479ea982205766c40b691a))
* **deps:** update dependency hk to v1.54.0 ([29b41e9](https://github.com/mrclrchtr/supi/commit/29b41e9cb73ecffb7a5bebf83ee188fb455f1e11))
* **deps:** update dependency tree-sitter to v0.25.1 ([1776667](https://github.com/mrclrchtr/supi/commit/17766677ba32627909419e96ea46a61cbbb7edd6))
* **deps:** update dependency typebox to v1.3.10 ([96c05b3](https://github.com/mrclrchtr/supi/commit/96c05b33efd6915253ec93f6250238488f40d131))
* **deps:** update pnpm to v11.18.0 ([41bfe25](https://github.com/mrclrchtr/supi/commit/41bfe254239d31190ee8cdb5a3735f27ee2d9563))
* **deps:** update pnpm to v11.19.0 ([3e175f2](https://github.com/mrclrchtr/supi/commit/3e175f2af35da8eae584731e8232aeccc3b1c467))
* **deps:** update pnpm to v11.20.0 ([d7487cf](https://github.com/mrclrchtr/supi/commit/d7487cf38b4c2b6deed63091caf41673ef960a74))
* **deps:** update pnpm/action-setup action to v6.0.10 ([3406b6f](https://github.com/mrclrchtr/supi/commit/3406b6fded3ebd6356a34d9004ec3e9dc6332637))
* **hk:** run commitlint via pnpm exec ([c0e6e82](https://github.com/mrclrchtr/supi/commit/c0e6e82e6fe892ad2bb99a58005097220324b415))
* mark intentional fire-and-forget promises for biome 2.5.6 ([76634ae](https://github.com/mrclrchtr/supi/commit/76634ae747a1814790b0448d4c61386adba52fbf))
* **scripts:** approve local installs and surface command failures ([c3718ac](https://github.com/mrclrchtr/supi/commit/c3718ac420eef3008a6689f42a4e4e254dcfae60))

## [4.4.0](https://github.com/mrclrchtr/supi/compare/v4.3.0...v4.4.0) (2026-07-30)


### Features

* **supi-review:** configure post-review agent behavior ([75359e3](https://github.com/mrclrchtr/supi/commit/75359e38c74a92917794c92cdb061df99371be69))


### Bug Fixes

* **deps:** update dependency jsdom to v30 ([5547f8a](https://github.com/mrclrchtr/supi/commit/5547f8af880ec2551966fd025df522679734f439))

## [4.3.0](https://github.com/mrclrchtr/supi/compare/v4.2.0...v4.3.0) (2026-07-30)


### Features

* **supi-code-intelligence:** show live LSP server states in footer ([e0ce64b](https://github.com/mrclrchtr/supi/commit/e0ce64b0690a71345bfc621d4c75aedc0eeb4849))


### Bug Fixes

* **supi-review:** avoid duplicate Code Intelligence tools ([50c6190](https://github.com/mrclrchtr/supi/commit/50c619007d85c836935ae373466128062dc042b0))

## [4.2.0](https://github.com/mrclrchtr/supi/compare/v4.1.0...v4.2.0) (2026-07-29)


### Features

* make code-intelligence overview comprehensive ([e095cdf](https://github.com/mrclrchtr/supi/commit/e095cdfea0d9caca65f434496db7ccff09a6f89b))
* **supi-extras:** add cross-worktree session cloning ([fdea663](https://github.com/mrclrchtr/supi/commit/fdea66359f2c0ec268dd96b3c778f358db852c53))
* **supi-tree-sitter:** add C and JVM outline support ([73d62d3](https://github.com/mrclrchtr/supi/commit/73d62d340c0fc06eb315efeae4d4e4beba426c5b))
* **supi-tree-sitter:** add HTML and SQL outline support ([290a0c1](https://github.com/mrclrchtr/supi/commit/290a0c1f90c0b25948efd3f06c26a919fc87d00f))
* **supi-tree-sitter:** add scripting outline support ([e4a4e27](https://github.com/mrclrchtr/supi/commit/e4a4e27a4e994c094bd1c6ca3e6a2975209adcb2))
* **supi-tree-sitter:** expand polyglot outline support ([ff951f1](https://github.com/mrclrchtr/supi/commit/ff951f1c00fa601f2dfb39291464342b8f7776fe))


### Bug Fixes

* align code intelligence language compatibility ([75a6b1e](https://github.com/mrclrchtr/supi/commit/75a6b1e258e3493c9f2e993ecfe85c931635519e))
* **supi-ask-user:** decode Unicode escapes in display text ([ed4671f](https://github.com/mrclrchtr/supi/commit/ed4671f304ae833265ba88c43448617f0f20a127))
* **supi-code-intelligence:** add recovery hints to symbol-not-found errors ([5aff058](https://github.com/mrclrchtr/supi/commit/5aff058f66be2a7fa40d408922dba48a4b6aeb88))
* **supi-code-intelligence:** skip tool registration when already loaded ([62650fb](https://github.com/mrclrchtr/supi/commit/62650fb2ab9821b44f2728de4c229efae06acc93))
* **supi-code-intelligence:** use WeakSet guard instead of getAllTools ([f068a32](https://github.com/mrclrchtr/supi/commit/f068a32ca80a6e7887304da89ef34b4744661cf5))

## [4.1.0](https://github.com/mrclrchtr/supi/compare/v4.0.0...v4.1.0) (2026-07-29)


### Features

* **supi-review:** add configurable review bootstrap ([4418130](https://github.com/mrclrchtr/supi/commit/441813048edc047784eb026edaea200f308564f9))
* **supi-review:** add local reviewer replay audits ([05c6b83](https://github.com/mrclrchtr/supi/commit/05c6b83a5b2d84f91074bb2803a0b6e870c90513))
* **supi-review:** distinguish advisory review findings ([fb5c6fb](https://github.com/mrclrchtr/supi/commit/fb5c6fb24ac7c9d1fc734eb4c1529ea3ba627cfd))
* **supi-review:** enrich collapsed review results ([#252](https://github.com/mrclrchtr/supi/issues/252)) ([9d6e33f](https://github.com/mrclrchtr/supi/commit/9d6e33f230f2c87ff6cf79e16d2000dd3ab971f7))
* **supi-review:** improve agent tool schemas ([665b502](https://github.com/mrclrchtr/supi/commit/665b502c7bd1a799ccc04179fc3eabbde5464f4c))
* **supi-review:** improve tool output rendering ([596a1ed](https://github.com/mrclrchtr/supi/commit/596a1ed46146fd7f78f512939421368519f69b35))
* **supi-review:** refine reviewer finding scopes ([4721e50](https://github.com/mrclrchtr/supi/commit/4721e50c61bbb74dedb95d4bba56ecf75086f72b))
* **supi-review:** run reviewers in frozen workspaces ([#252](https://github.com/mrclrchtr/supi/issues/252)) ([4f25660](https://github.com/mrclrchtr/supi/commit/4f2566057a991d3cc1a54b4cf5a908c8f60efea9))
* **supi-review:** show running review details ([#252](https://github.com/mrclrchtr/supi/issues/252)) ([dddf507](https://github.com/mrclrchtr/supi/commit/dddf50771a6e21824b659275ca51e899f378422b))


### Bug Fixes

* approve local package uninstalls ([0fd75f9](https://github.com/mrclrchtr/supi/commit/0fd75f99c533ad3ac8c5504d26d4924a230e4fe0))
* harden review runtime contracts ([7433898](https://github.com/mrclrchtr/supi/commit/7433898b5b5555796108b61cea9633f8ad43ae1f))

## [4.0.0](https://github.com/mrclrchtr/supi/compare/v3.2.0...v4.0.0) (2026-07-29)


### ⚠ BREAKING CHANGES

* **supi-code-intelligence:** The code_* family is now eight tools with nested exact-one target selectors and closed one-key schemas. code_impact is removed. code_graph exposes only references, structural callees, and implementations. Flat targetId/file/line/character/symbol fields are retired without aliases.

### Features

* **supi-code-intelligence:** deepen session and LSP runtime, remove code_impact ([eaebb8a](https://github.com/mrclrchtr/supi/commit/eaebb8a6be2563190e150a33bfaa1d1d8f827f67))
* **supi-code-intelligence:** narrow code_find to code-aware search ([a895c47](https://github.com/mrclrchtr/supi/commit/a895c476ea0e11f8e0ded5290f4ea4bf658b59fa)), closes [#203](https://github.com/mrclrchtr/supi/issues/203)
* **supi-code-intelligence:** remove ambient diagnostics and built-in tool overrides ([1eacb06](https://github.com/mrclrchtr/supi/commit/1eacb06ab9d2d6de42aae7c84473860772ed0864)), closes [#207](https://github.com/mrclrchtr/supi/issues/207)
* **supi-code-intelligence:** restrict health to live observations ([3efddab](https://github.com/mrclrchtr/supi/commit/3efddab3e8fdb20ebba219b998e7c2b94c486309)), closes [#199](https://github.com/mrclrchtr/supi/issues/199)
* **supi-code-intelligence:** show diagnostic messages in detailed code_health ([8cefacf](https://github.com/mrclrchtr/supi/commit/8cefacfd706c3b78006d2d23d8bf7ad2441ad9b0))


### Bug Fixes

* harden trust, paths, timers, coordinates, and refactor application ([8cb3088](https://github.com/mrclrchtr/supi/commit/8cb3088b5462d777a7c11a0f08a097d79bb8f358))
* harden trust, paths, timers, coordinates, and refactor application ([28027d2](https://github.com/mrclrchtr/supi/commit/28027d2338a45001c25960d7a069e7ef94a9641d))
* **supi-code-intelligence:** assemble requested health evidence ([5af08f0](https://github.com/mrclrchtr/supi/commit/5af08f0ff848ba14dbfbc5fa80d8fdc5713bba1e)), closes [#187](https://github.com/mrclrchtr/supi/issues/187)
* **supi-code-intelligence:** avoid duplicate resolve error prefixes ([fe69382](https://github.com/mrclrchtr/supi/commit/fe6938205bcc170a0c3c7f3022e402ade3c5df72))
* **supi-code-intelligence:** correct live tool edge cases ([5cf94f3](https://github.com/mrclrchtr/supi/commit/5cf94f36b703946b07a00576782d24fdb710587c))
* **supi-code-intelligence:** correct refactor tool reporting ([62b89b6](https://github.com/mrclrchtr/supi/commit/62b89b6a93646610a2fce4742ba4485aac3244ac))
* **supi-code-intelligence:** correct target and health evidence ([6a049dc](https://github.com/mrclrchtr/supi/commit/6a049dc19872bafae171adb9d3aaf9957b60635d))
* **supi-code-intelligence:** harden code evidence contracts ([72e398d](https://github.com/mrclrchtr/supi/commit/72e398d4c35edb9827c6359a0293baabca374569))
* **supi-code-intelligence:** import token budget utils, handle refactor-apply recovery ([df806f3](https://github.com/mrclrchtr/supi/commit/df806f3d472381b039907fe546830c7182981088))
* **supi-code-intelligence:** make AST scans operation-aware ([e7edaa7](https://github.com/mrclrchtr/supi/commit/e7edaa777f65498841853b5b0814ae0166901065))
* **supi-code-intelligence:** make point inspection truthful ([4a35a93](https://github.com/mrclrchtr/supi/commit/4a35a9395ecb5a0617659a585670260438f7046b)), closes [#209](https://github.com/mrclrchtr/supi/issues/209)
* **supi-code-intelligence:** merge type-alias target evidence ([2dac5de](https://github.com/mrclrchtr/supi/commit/2dac5de3afe569d06849171c1a65fa8a7f63b27b)), closes [#201](https://github.com/mrclrchtr/supi/issues/201)
* **supi-code-intelligence:** normalize graph provider locations ([162b347](https://github.com/mrclrchtr/supi/commit/162b3476cc1f9a91ca77e8d4605b7ed97f24246e)), closes [#211](https://github.com/mrclrchtr/supi/issues/211)
* **supi-code-intelligence:** preserve code_find query semantics ([f75c089](https://github.com/mrclrchtr/supi/commit/f75c0898832e0286802aad1c5549d2b74e888b3d))
* **supi-code-intelligence:** prioritize top-level declarations ([3bb0532](https://github.com/mrclrchtr/supi/commit/3bb0532f6e5a0dc1a83f0a30904eeed023343a27)), closes [#235](https://github.com/mrclrchtr/supi/issues/235)
* **supi-code-intelligence:** refine target display kind ([b331406](https://github.com/mrclrchtr/supi/commit/b33140609c89766c8525a5e7e7045f7ff7a317e9))
* **supi-code-intelligence:** remove dead capability warning state, simplify language detection ([c68425f](https://github.com/mrclrchtr/supi/commit/c68425f069e33065940030fba0f599fac85dc0e3))
* **supi-code-intelligence:** remove unsupported AST test kind ([6de41f8](https://github.com/mrclrchtr/supi/commit/6de41f889ce03b04ea8983337553e2e9ad4433a1)), closes [#202](https://github.com/mrclrchtr/supi/issues/202)
* **supi-code-intelligence:** report health evidence truthfully ([f8de7d7](https://github.com/mrclrchtr/supi/commit/f8de7d7c8b06e88107358ce2f063d3e682fba504))
* **supi-code-intelligence:** restrict orientation to observed facts ([ce03087](https://github.com/mrclrchtr/supi/commit/ce030876f2f66d2a4c8051fe28e131181d5bbeb3))
* **supi-code-intelligence:** search nested outline declarations ([91a754c](https://github.com/mrclrchtr/supi/commit/91a754c8de241bada148be61f019dd6b955f0f6a))
* **supi-code-intelligence:** sync discovery metadata ([8e4ac62](https://github.com/mrclrchtr/supi/commit/8e4ac62ba8a725174d39c339286a989725c00739))
* **supi-code-intelligence:** unify tool evidence summaries ([4fae196](https://github.com/mrclrchtr/supi/commit/4fae1964c2d08ead3d806749ed8cb50318de1fbc)), closes [#188](https://github.com/mrclrchtr/supi/issues/188)
* **supi-extras:** add @ path guidance ([dd8127d](https://github.com/mrclrchtr/supi/commit/dd8127d1b272533aab5f04a7c56a016f992d4f32))

## [3.2.0](https://github.com/mrclrchtr/supi/compare/v3.1.0...v3.2.0) (2026-07-28)


### Features

* **supi-review:** expand target-aware review tools ([6a15c7f](https://github.com/mrclrchtr/supi/commit/6a15c7fcd84f440e575cf29f22af0e85916cae34))


### Bug Fixes

* **supi-review:** harden review execution lifecycle ([cba4750](https://github.com/mrclrchtr/supi/commit/cba4750f80c37604bf77956bcd6b220a8a914825))

## [3.1.0](https://github.com/mrclrchtr/supi/compare/v3.0.0...v3.1.0) (2026-07-27)


### Features

* **supi-review:** replace JSON editor with step-by-step task wizard ([0f686ba](https://github.com/mrclrchtr/supi/commit/0f686ba7cfd55e5bcaf2b83c0cc19a6ff2e0ebb8))


### Bug Fixes

* **supi-review:** accept short commit hashes and resolve to full ids ([70d3e1b](https://github.com/mrclrchtr/supi/commit/70d3e1b898a1f2d288dd2f747263ef14284dfb27))
* **supi-review:** make target parsing lenient and report specific snapshot errors ([a56db12](https://github.com/mrclrchtr/supi/commit/a56db1258aa927a35907abb16e36c2561449aa1d))
* **supi-review:** surface model error details in failed review diagnostics ([82afc31](https://github.com/mrclrchtr/supi/commit/82afc31c3cde6e342dcc75fcdfe319aed94e039e))

## [3.0.0](https://github.com/mrclrchtr/supi/compare/v2.8.0...v3.0.0) (2026-07-27)


### ⚠ BREAKING CHANGES

* **supi-review:** separate review policy from execution

### Features

* **supi-review:** add dual-surface TUI rendering for review tools ([74404a0](https://github.com/mrclrchtr/supi/commit/74404a0eff68795c356106126f66e1bc2f23b48d))
* **supi-review:** separate review policy from execution ([88976d8](https://github.com/mrclrchtr/supi/commit/88976d89bfe5a8e56133224eae90b0aa5dae9a51))


### Bug Fixes

* **deps:** lock file maintenance ([b4d1d90](https://github.com/mrclrchtr/supi/commit/b4d1d906ac46fdf09dfd0d018ba6a11267b72e69))
* **deps:** update pnpm to v11.17.0 ([a3d8027](https://github.com/mrclrchtr/supi/commit/a3d8027c82b8f6210d187c0b855ab59f52310fe6))
* **supi-code-intelligence:** prevent test timeouts from slow dynamic imports ([bc05d29](https://github.com/mrclrchtr/supi/commit/bc05d29788b45c1b2d45090277d8ccafc63449d1))
* **supi-review:** improve spinner lifecycle, error messages, and collapsed labels ([5c466ac](https://github.com/mrclrchtr/supi/commit/5c466ac146de7ac2a7edf36cae3418d6aafda4a7))

## [2.8.0](https://github.com/mrclrchtr/supi/compare/v2.7.0...v2.8.0) (2026-07-26)


### Features

* **supi-review:** configure agent tool model ([d42325a](https://github.com/mrclrchtr/supi/commit/d42325af6dcac1fe1ba016a23d26ea572659067d))

## [2.7.0](https://github.com/mrclrchtr/supi/compare/v2.6.1...v2.7.0) (2026-07-26)


### Features

* **supi-context:** separate concise snapshots from TUI reports ([c9b2947](https://github.com/mrclrchtr/supi/commit/c9b294783285b9299d2b70c99c9faa65440b0100))
* **supi-review:** retain child lifecycle traces ([cad02e0](https://github.com/mrclrchtr/supi/commit/cad02e0482956c4e1562196676352ac0461ca05e)), closes [#223](https://github.com/mrclrchtr/supi/issues/223)


### Bug Fixes

* **deps:** update dependency clipboardy to v5.3.2 ([2134e71](https://github.com/mrclrchtr/supi/commit/2134e715876f17732cfa61de866b07d19819e716))
* **deps:** update dependency clipboardy to v5.3.2 ([86f337d](https://github.com/mrclrchtr/supi/commit/86f337d93f85f0442e8933563906711a1fb3ceaf))
* **deps:** update pnpm to v11.16.0 ([9061ba5](https://github.com/mrclrchtr/supi/commit/9061ba55d9129dc42a75837620f4400e9e6ed1ef))

## [2.6.1](https://github.com/mrclrchtr/supi/compare/v2.6.0...v2.6.1) (2026-07-25)


### Bug Fixes

* **deps:** lock file maintenance ([1d8912f](https://github.com/mrclrchtr/supi/commit/1d8912f0fb0d6f49598216c3a1da429e38a3cb6f))
* **deps:** upgrade pi to v0.82.0 ([f6998be](https://github.com/mrclrchtr/supi/commit/f6998be6e831120f422fa8f1630b1a05a68672f9))

## [2.6.0](https://github.com/mrclrchtr/supi/compare/v2.5.0...v2.6.0) (2026-07-25)


### Features

* **supi-review:** add agent-driven review workflow ([fc01b6e](https://github.com/mrclrchtr/supi/commit/fc01b6ed71b9e21d82548429d6c3bdafd9ab2c6d))


### Bug Fixes

* **deps:** update actions/checkout action to v7.0.1 ([d54a27d](https://github.com/mrclrchtr/supi/commit/d54a27d5a92f5a38bdb09f3ad2b21169e766a230))
* **deps:** update dependency @biomejs/biome to v2.5.5 ([6ed6ebd](https://github.com/mrclrchtr/supi/commit/6ed6ebde4cdca03de1f8b363113ddd2d2b53051f))
* **deps:** update dependency hk to v1.52.0 ([a26c2a8](https://github.com/mrclrchtr/supi/commit/a26c2a8e6c4115cf3ddc0d3b7eee240528ca6728))
* **deps:** update dependency hk to v1.53.0 ([4573f1f](https://github.com/mrclrchtr/supi/commit/4573f1ff7e527644232226bcb0dcf026758b48d5))
* **deps:** update dependency pkl to v0.32.1 ([cbdaa82](https://github.com/mrclrchtr/supi/commit/cbdaa823444a166c4ae1cc8da9f76171a9f646e8))
* **deps:** update pnpm to v11.14.0 ([74df414](https://github.com/mrclrchtr/supi/commit/74df414c4870432d3ad36ac72c7609406bde7d8e))
* **deps:** update pnpm to v11.15.0 ([8f4cc4c](https://github.com/mrclrchtr/supi/commit/8f4cc4c188eaa487c312cfc2a2f54f4dfd9ff941))
* **deps:** update pnpm to v11.15.1 ([da63bb2](https://github.com/mrclrchtr/supi/commit/da63bb266b24c09443a2c948ffb4e2d354ede2d5))
* **supi-review:** allow context overflow recovery ([b087655](https://github.com/mrclrchtr/supi/commit/b087655e84f45c330e77adc414df4a06a88bb4cd))

## [2.5.0](https://github.com/mrclrchtr/supi/compare/v2.4.1...v2.5.0) (2026-07-19)


### Features

* **ask-user:** reuse registered custom editor for the dialog text field ([4012414](https://github.com/mrclrchtr/supi/commit/40124143d288b6233eed3a9f554eb521b6a1d8dd)), closes [#195](https://github.com/mrclrchtr/supi/issues/195)


### Bug Fixes

* **ask-user:** preserve modal custom editor behavior ([58478b7](https://github.com/mrclrchtr/supi/commit/58478b7cce5a74d9eca6258184b96adf2d5bd622))
* **ci:** adapt to biome 2.5.4 ([2b763a2](https://github.com/mrclrchtr/supi/commit/2b763a294189f40fb3c8c547f5cb4bb65ffbf9fc))
* **deps:** update dependency @biomejs/biome to v2.5.4 ([0b3406b](https://github.com/mrclrchtr/supi/commit/0b3406bac70e6d4d76aa86e913caed50e0c30826))
* **deps:** update pnpm to v11.13.1 ([c393580](https://github.com/mrclrchtr/supi/commit/c393580781ef8bb4912288333057b902b92b1ea1))
* **test-utils:** stabilize makeCtx declaration type ([1f37694](https://github.com/mrclrchtr/supi/commit/1f37694cdc882c5a95b174cfe489f956c18bef08))

## [2.4.1](https://github.com/mrclrchtr/supi/compare/v2.4.0...v2.4.1) (2026-07-15)


### Bug Fixes

* **deps:** update dependency tree-sitter-cli to v0.26.11 ([f11d93b](https://github.com/mrclrchtr/supi/commit/f11d93b7d988c045f2bb5ce6466272c7791436ed))
* **deps:** update dependency web-tree-sitter to v0.26.11 ([508bbb5](https://github.com/mrclrchtr/supi/commit/508bbb5ec28fe6751bbccd18d916e4dad9c8bdcc))
* **deps:** update dependency web-tree-sitter to v0.26.11 ([973acbd](https://github.com/mrclrchtr/supi/commit/973acbd6e428c17eaff4aa776eb63df6ce198464))
* **deps:** update pnpm to v11.12.0 ([40b1a1f](https://github.com/mrclrchtr/supi/commit/40b1a1fab470f6d502be9c523bd68572b34487ee))
* **deps:** update pnpm to v11.13.0 ([098655f](https://github.com/mrclrchtr/supi/commit/098655f0eed310e6971d6074a19bfc54e0ee5ae8))

## [2.4.0](https://github.com/mrclrchtr/supi/compare/v2.3.2...v2.4.0) (2026-07-14)


### Features

* **supi-review:** use max thinking for child sessions ([faa09cc](https://github.com/mrclrchtr/supi/commit/faa09ccbc98a8d13afc94d9be05f168592df1e7b))


### Bug Fixes

* **deps:** lock file maintenance ([d06669b](https://github.com/mrclrchtr/supi/commit/d06669b3438f626e7398b03a25df0f68ef2b49b1))
* **deps:** update actions/setup-node action to v6.5.0 ([caafb53](https://github.com/mrclrchtr/supi/commit/caafb531ccb17a19a789ba41f68a24da4c714c84))
* **deps:** update actions/setup-node action to v7 ([0ea0e0b](https://github.com/mrclrchtr/supi/commit/0ea0e0bdb55f2e8f73a6c66307e8ea29b88603af))
* **deps:** update dependency hk to v1.51.0 ([29d3a79](https://github.com/mrclrchtr/supi/commit/29d3a79e9b517e872026148163e83828cf127126))
* **deps:** update pnpm to v11.11.0 ([6a6ab73](https://github.com/mrclrchtr/supi/commit/6a6ab73e29372839c5e86fd0ef6eb8af20b3d73c))

## [2.3.2](https://github.com/mrclrchtr/supi/compare/v2.3.1...v2.3.2) (2026-07-12)


### Bug Fixes

* **deps:** update dependency typebox to v1.3.6 ([df48a20](https://github.com/mrclrchtr/supi/commit/df48a20b86799665d8a72ee7df2bcc1439658590))
* **supi-extras:** rename model-effort-colors to supi-footer ([7509f52](https://github.com/mrclrchtr/supi/commit/7509f5210db21a22c2319ff99f17ec0130c1853a))

## [2.3.1](https://github.com/mrclrchtr/supi/compare/v2.3.0...v2.3.1) (2026-07-11)


### Bug Fixes

* **deps:** update dependency @biomejs/biome to v2.5.3 ([086327e](https://github.com/mrclrchtr/supi/commit/086327e554a203b41052dc3395a995c5dcd83b61))
* **deps:** update dependency @commitlint/cli to v21.2.1 ([c85d835](https://github.com/mrclrchtr/supi/commit/c85d83558a39898edc25c560d03513cb902a0b97))
* **deps:** update dependency @types/node to v25.9.5 ([a927397](https://github.com/mrclrchtr/supi/commit/a9273974fde53138c127e18c2e9bc5c6406ae096))
* **deps:** update dependency typebox to v1.3.5 ([78d8663](https://github.com/mrclrchtr/supi/commit/78d8663a1cce0405a62b57f1c55b18f252efc6a6))

## [2.3.0](https://github.com/mrclrchtr/supi/compare/v2.2.1...v2.3.0) (2026-07-10)


### Features

* **supi-ask-user:** label tool results with "decision" for tree visibility ([15c5782](https://github.com/mrclrchtr/supi/commit/15c57823ec5ae89ff413b0e0b913d8e4c7eaa651))
* **supi-ask-user:** rename option.preview to option.details with model-facing guidance ([f8ede36](https://github.com/mrclrchtr/supi/commit/f8ede363c27bd546367cd930d90fd3a07082d121))


### Bug Fixes

* **deps:** update dependency vitest to v4.1.10 ([0d87e50](https://github.com/mrclrchtr/supi/commit/0d87e5082c0500a4ba60be85323177f318c9f805))

## [2.2.1](https://github.com/mrclrchtr/supi/compare/v2.2.0...v2.2.1) (2026-07-08)


### Bug Fixes

* **deps:** update dependency pkl to v0.32.0 ([be321b5](https://github.com/mrclrchtr/supi/commit/be321b52cb6fb21690b84b5e9859c7d44bbf781b))
* **supi-lsp:** prevent orphaned LSP servers after PI shutdown ([16544d7](https://github.com/mrclrchtr/supi/commit/16544d7e90f54e56506191a19350290a2097edab))
* **supi-review:** increase reviewer timeout from 20m to 60m ([db7e769](https://github.com/mrclrchtr/supi/commit/db7e769d6150fbbf8173d417fab8942a913cd053))

## [2.2.0](https://github.com/mrclrchtr/supi/compare/v2.1.0...v2.2.0) (2026-07-08)


### Features

* **supi-core:** declarative settings schema with source-aware inheritance ([054a4ee](https://github.com/mrclrchtr/supi/commit/054a4ee5a0b2d14ee55232c03b94b796236bf5f9))
* **supi-prompt-suggestions:** secure ghost-suggestion lifecycle, auth, and TUI gating ([7de8194](https://github.com/mrclrchtr/supi/commit/7de81946efbc51ac1613f2a31aa21761028343de))


### Bug Fixes

* **deps:** update dependency hk to v1.50.0 ([a5949f3](https://github.com/mrclrchtr/supi/commit/a5949f3239056099475176200e5fb109ce435127))
* **deps:** update dependency typebox to v1.3.4 ([4b58167](https://github.com/mrclrchtr/supi/commit/4b58167b22f530c9896d627c05a2e22e2c16a6ed))
* **deps:** update pnpm to v11.10.0 ([3b5a545](https://github.com/mrclrchtr/supi/commit/3b5a54549c303b12f174e437084261cfc944a192))
* **supi-review:** compute SelectList primary column width from actual labels ([8e93987](https://github.com/mrclrchtr/supi/commit/8e9398791ad885fd364b41a9368219940a9d63d4))
* **supi:** truncate TUI lines in footer stats and context report file rows ([13cc6ab](https://github.com/mrclrchtr/supi/commit/13cc6ab7fb2d29884165a5afc92a11b0c015686a))

## [2.1.0](https://github.com/mrclrchtr/supi/compare/v2.0.6...v2.1.0) (2026-07-06)


### Features

* **supi-code-intelligence:** support multi-scope code_find ([84aea5f](https://github.com/mrclrchtr/supi/commit/84aea5fb0e69a65fe8fcbfb5d1f1119818cacd4c))
* **supi-core:** migrate settings to event-bus, add prompt-surface overrides ([50dfed2](https://github.com/mrclrchtr/supi/commit/50dfed2948cbdf37ae8627a7f8dbc515cf7f5428))
* **supi-prompt-suggestions:** improve prompt specificity and skip/abort generation on input ([bf88bc2](https://github.com/mrclrchtr/supi/commit/bf88bc2b305ef16e67d2163943b80dcdafd557fc))


### Bug Fixes

* **deps:** lock file maintenance ([d6169c7](https://github.com/mrclrchtr/supi/commit/d6169c722e8e8c601313acf42a824fe7731dcf47))
* **deps:** update dependency @biomejs/biome to v2.5.2 ([1adcaee](https://github.com/mrclrchtr/supi/commit/1adcaeef359503ac30d150b69a78aeeee85cb924))

## [2.0.6](https://github.com/mrclrchtr/supi/compare/v2.0.5...v2.0.6) (2026-07-05)


### Bug Fixes

* **deps:** update dependency typebox to v1.3.3 ([9ed0178](https://github.com/mrclrchtr/supi/commit/9ed017807fd562fa16179f27a78847b8ed000751))

## [2.0.5](https://github.com/mrclrchtr/supi/compare/v2.0.4...v2.0.5) (2026-07-03)


### Bug Fixes

* **deps:** update commitlint monorepo to v21.2.0 ([67afb7c](https://github.com/mrclrchtr/supi/commit/67afb7cc170a6537cfcc94ca5e7db729232bdb05))
* **deps:** update dependency vscode-jsonrpc to v9.0.1 ([0dd8bd9](https://github.com/mrclrchtr/supi/commit/0dd8bd937d687fd57592767b9e8af206aac9c84a))
* **deps:** update dependency vscode-languageserver-protocol to v3.18.2 ([0b8ebc4](https://github.com/mrclrchtr/supi/commit/0b8ebc4a4835617ff174ac38c4dcce1fbc5fb9ae))

## [2.0.4](https://github.com/mrclrchtr/supi/compare/v2.0.3...v2.0.4) (2026-07-02)


### Bug Fixes

* **deps:** update dependency hk to v1.49.0 ([227457c](https://github.com/mrclrchtr/supi/commit/227457cc4d82de2a3b201874aa3a7006731e2247))
* **deps:** update dependency tree-sitter-cli to v0.26.10 ([899d550](https://github.com/mrclrchtr/supi/commit/899d5509880da327b22618a54a84ef3b7c851b4e))
* **deps:** update dependency typebox to v1.3.2 ([02c467c](https://github.com/mrclrchtr/supi/commit/02c467c7f64fb51670627c95c1739b73622d1746))
* **deps:** update dependency web-tree-sitter to v0.26.10 ([f9d0673](https://github.com/mrclrchtr/supi/commit/f9d0673e76cc384d1a5ad4bd9cbcf3cdc5d800f4))
* **deps:** update dependency web-tree-sitter to v0.26.10 ([0a7ef15](https://github.com/mrclrchtr/supi/commit/0a7ef158d86cc43e2f9a230773c68cbfb306b6a0))

## [2.0.3](https://github.com/mrclrchtr/supi/compare/v2.0.2...v2.0.3) (2026-06-29)


### Bug Fixes

* **supi-debug:** throw on denied access, truncate output, fix schema and status-log ([5713965](https://github.com/mrclrchtr/supi/commit/5713965d003a8488de914828387f4eb836a76727))

## [2.0.2](https://github.com/mrclrchtr/supi/compare/v2.0.1...v2.0.2) (2026-06-29)


### Bug Fixes

* **deps:** lock file maintenance ([bac65e2](https://github.com/mrclrchtr/supi/commit/bac65e2d8b74292a4b46b7073b8187103be9259d))
* **supi-prompt-suggestions:** add debug logging for model errors ([c9f831e](https://github.com/mrclrchtr/supi/commit/c9f831ec73778956611a30324f25262ef0cb6055))

## [2.0.1](https://github.com/mrclrchtr/supi/compare/v2.0.0...v2.0.1) (2026-06-29)


### Bug Fixes

* **supi-prompt-suggestions:** add missing repository, bugs, homepage, keywords, publishConfig ([a8efd55](https://github.com/mrclrchtr/supi/commit/a8efd5537d0a9685ffe2229ec00031929522d91e))

## [2.0.0](https://github.com/mrclrchtr/supi/compare/v1.16.1...v2.0.0) (2026-06-29)


### ⚠ BREAKING CHANGES

* **supi-code-intelligence:** v2 workflow tool surface ([#82](https://github.com/mrclrchtr/supi/issues/82))
* **supi-code-intel, TNDM-A9AQF4:** remove lsp_*/tree_sitter_* from public surface, add code_health
* **supi:** consolidate install surface under code-intelligence

### Features

* **supi-ci, supi-lsp:** enforce always-on coverage policy and degraded-coverage warnings ([78fc349](https://github.com/mrclrchtr/supi/commit/78fc34947918b542eec315d3577abdc1d0181344))
* **supi-code-intel, TNDM-99VDZS:** absorb lsp_hover into code_brief anchored output ([79c5780](https://github.com/mrclrchtr/supi/commit/79c5780266a92d0b34a2bab8d040808cab042d61))
* **supi-code-intel, TNDM-A9AQF4:** remove lsp_*/tree_sitter_* from public surface, add code_health ([004811a](https://github.com/mrclrchtr/supi/commit/004811abb5826fdf97299590d7d514cd226cbaa5))
* **supi-code-intel, TNDM-AQSQ4R:** add code_context workflow tool ([d84d71c](https://github.com/mrclrchtr/supi/commit/d84d71cc6183e092364f1801f587cb7129af390c))
* **supi-code-intel, TNDM-CE3914:** add code action suggestions to code_health detailed output ([3341b27](https://github.com/mrclrchtr/supi/commit/3341b27baf57e22df2e0245610eda34861495ed3))
* **supi-code-intel, TNDM-D7KHN3:** enrich code_brief with outline, imports, exports, diagnostics ([a78da45](https://github.com/mrclrchtr/supi/commit/a78da45c9d2424ab8a5cd7fa704c9781193eb9a3))
* **supi-code-intel, TNDM-D7KHN3:** merge code_map into code_brief as directory inventory enrichment ([c019702](https://github.com/mrclrchtr/supi/commit/c019702b05ded0e02046de17e5869c31f58bb19c))
* **supi-code-intel, TNDM-HDP0J4:** merge references/calls/implementations into code_graph ([f94a64b](https://github.com/mrclrchtr/supi/commit/f94a64bad6130adb19461335e615f0492549b8da))
* **supi-code-intel, TNDM-HX7YGV:** activate code_impact ([01eab40](https://github.com/mrclrchtr/supi/commit/01eab4053c9eb20fa0e230a0787ddda8ee0d8ead))
* **supi-code-intel, TNDM-J9QHYW:** split code_relations/code_refactor into 5 focused tools ([3076c64](https://github.com/mrclrchtr/supi/commit/3076c643b9f2fc8b96ddb3191354a9d3867f9b22))
* **supi-code-intel, TNDM-JSDGJP:** add workflow v2 skeleton ([c3f7c13](https://github.com/mrclrchtr/supi/commit/c3f7c13cf487494d424e66483c69852bb74c321b))
* **supi-code-intel, TNDM-K58BNX:** extract code_inspect tool ([7fa5f1c](https://github.com/mrclrchtr/supi/commit/7fa5f1c67d5dea1cce968bfa37a541e79f01d0cc))
* **supi-code-intel, TNDM-QNNVTH:** harden code-only surface ([8a7fd56](https://github.com/mrclrchtr/supi/commit/8a7fd56166746049800bff88666e51abee3141b8))
* **supi-code-intel, TNDM-WS4F5Z:** generalize refactor plans ([0ff3a12](https://github.com/mrclrchtr/supi/commit/0ff3a1237cbf992b2cb53bf5b66640598bfb4728))
* **supi-code-intel, TNDM-XR4Z47:** activate code_resolve with targetId handles ([837f7d1](https://github.com/mrclrchtr/supi/commit/837f7d11de0cb93e428f47690448452482d0a87c))
* **supi-code-intel,supi-lsp:** harden workflow tool contracts ([5b17a20](https://github.com/mrclrchtr/supi/commit/5b17a2091c9b6d059af6f63eea73491365982434))
* **supi-code-intel,supi-tree-sitter:** support AST call search ([ac3d553](https://github.com/mrclrchtr/supi/commit/ac3d55317fc9caab54fe46965e4fc3fa2fdf3180))
* **supi-code-intel:** add TUI rendering for all code-intelligence tools ([7b855a3](https://github.com/mrclrchtr/supi/commit/7b855a3a3f5abb5a771b7c1186f1841a51fd907b))
* **supi-code-intel:** calleeDepth, AST kinds, tool params, LSP footer ([ccf9fd4](https://github.com/mrclrchtr/supi/commit/ccf9fd45499da82a117272c3489f6a23dd589054))
* **supi-code-intel:** chain-next resolve hints, enriched defs, staleness banner, auto-detect find ([4cb9d91](https://github.com/mrclrchtr/supi/commit/4cb9d9127feee7415be3957f01e8f1987a8af0c3))
* **supi-code-intel:** compress reference and impact output with smart line ranges ([8ae7001](https://github.com/mrclrchtr/supi/commit/8ae700189604f35f54a6fccbae2d5b614b5b2bd7))
* **supi-code-intel:** evidence-list truncation disclosure for public tools ([9231a4a](https://github.com/mrclrchtr/supi/commit/9231a4ad1d559601922cc5523bf5456d94aaa98d))
* **supi-code-intel:** finalize workflow tool surface ([4eca291](https://github.com/mrclrchtr/supi/commit/4eca2912a97ca7732965775af4478e57dca5263d))
* **supi-code-intel:** honor include in orientation mode, drop Next-steps from renderers ([a656b1e](https://github.com/mrclrchtr/supi/commit/a656b1e77cc41d6a965baf3cc40aafe4ac1952cc))
* **supi-code-intel:** implement imports/exports in code_graph, tune context budget ([2f602d1](https://github.com/mrclrchtr/supi/commit/2f602d1bc2e36263604e471bbee6a305611fdc28))
* **supi-code-intel:** language-agnostic structured search with tree-sitter callSites ([ae85014](https://github.com/mrclrchtr/supi/commit/ae8501428646d99e2dbe9458dc86c45b84534cde))
* **supi-code-intelligence:** v2 workflow tool surface ([#82](https://github.com/mrclrchtr/supi/issues/82)) ([2f879f2](https://github.com/mrclrchtr/supi/commit/2f879f286f10032142a9fbf3f4f6d058f667c69e))
* **supi-code-intel:** refuse rename on declaration anchor targets ([c4ae45d](https://github.com/mrclrchtr/supi/commit/c4ae45d2793da70b041d75f334b53d2642aff843))
* **supi-code-intel:** resolve real symbol targets from anchored coordinates ([eefb6ea](https://github.com/mrclrchtr/supi/commit/eefb6ea1870054c2d400a52534bda4ed50df2a41))
* **supi-code-intel:** restore CI status as interactive /supi-ci-status overlay ([b637141](https://github.com/mrclrchtr/supi/commit/b637141de5bdc6f91f505de9d9530f4f61ca0444))
* **supi-code-intel:** tool-guidance compliance pass ([f57770b](https://github.com/mrclrchtr/supi/commit/f57770b301fec61a3d4958d48eb32b19491242bd))
* **supi-context:** render context tool output ([ada92c1](https://github.com/mrclrchtr/supi/commit/ada92c137cac21b71fd25f4ab7cddd9eae156ad5))
* **supi-lsp,supi-code-intel:** semantic readiness pipeline with pending state and bounded auto-wait ([6aa0aed](https://github.com/mrclrchtr/supi/commit/6aa0aed50e927cbe3c10650b0d26c855f9830730))
* **supi-lsp:** gate semantic queries on server readiness via work-done-progress ([e58953c](https://github.com/mrclrchtr/supi/commit/e58953cb5cf90270ff1168254e458539c328e732))
* **supi-prompt-suggestions:** add prompt-suggestions extension ([c874386](https://github.com/mrclrchtr/supi/commit/c8743867c634051d03ba5ea7ebdda801b73fd264))


### Bug Fixes

* **deps:** lock file maintenance ([6cfdce3](https://github.com/mrclrchtr/supi/commit/6cfdce3f99a99f46d57b19bcacf39038c4202425))
* **pack-staged:** add missing report export, remove unused biome-ignore ([2ee70a9](https://github.com/mrclrchtr/supi/commit/2ee70a9ce3e128377371141c3724548032c5c4cc))
* **pack:** relax system-dir guard so test fixtures in /tmp pass on Linux CI ([4ea2877](https://github.com/mrclrchtr/supi/commit/4ea28775cf4b23d60481f579aed590acb4d2be1c))
* **pack:** remove dangling symlinks before staging ([020315a](https://github.com/mrclrchtr/supi/commit/020315a1d8a36e6150e0ba238bbd82e7918acac9))
* **supi-code-intel, TNDM-JSDGJP:** tighten workflow skeleton contracts ([20635b1](https://github.com/mrclrchtr/supi/commit/20635b140ba8ab625b9bb4afcdc3d752af8bad01))
* **supi-code-intel:** add container to targetId hash ([1b30cfb](https://github.com/mrclrchtr/supi/commit/1b30cfb0a1cd00d8c2053d4d32e0e0cef1ccc0ac))
* **supi-code-intel:** address tool review — paths, filters, dead code, enum gaps ([b794397](https://github.com/mrclrchtr/supi/commit/b7943979c41fece6912e547fb9499d074d50ee64))
* **supi-code-intel:** align trust surfaces with evidence contract ([b9f9d8f](https://github.com/mrclrchtr/supi/commit/b9f9d8fd5aef9cb22af184baf576b37ce8501469))
* **supi-code-intel:** bounded tool/package-aware test discovery and deduplicate reference display ([fe874eb](https://github.com/mrclrchtr/supi/commit/fe874eb3b8873d4d068a4db9cb28a5a81960f9c1))
* **supi-code-intel:** close review follow-ups ([70c3aea](https://github.com/mrclrchtr/supi/commit/70c3aeab137f4ebf23f6093428fb6f8f48897feb))
* **supi-code-intel:** expose tests provenance and details ([7042c11](https://github.com/mrclrchtr/supi/commit/7042c11280567cb13647be67b5d2f3c0b702904c))
* **supi-code-intel:** handle vscode-languageserver-types v3.18.0 Diagnostic.message widening ([6796467](https://github.com/mrclrchtr/supi/commit/6796467436966eefbeaf3d74c949d66ec88d5b8d))
* **supi-code-intel:** harden code_find evidence contract and align schema ([df332da](https://github.com/mrclrchtr/supi/commit/df332da77f6b127cc8271cf1a489b7d3241abb7c))
* **supi-code-intel:** harden evidence contract for code_graph, code_impact, and test discovery ([815603f](https://github.com/mrclrchtr/supi/commit/815603fdb0843cec78924c44f1eb010b70d67ac5))
* **supi-code-intel:** ignore zero-count health diagnostics ([491df15](https://github.com/mrclrchtr/supi/commit/491df152e0adf16f77ea86c26105fde2f97cd761))
* **supi-code-intel:** make truncation test order-independent to fix flaky failure ([062173f](https://github.com/mrclrchtr/supi/commit/062173f5e44c1500dbd86354936127f4287b2372))
* **supi-code-intel:** pass resolved position to test discovery, dedupe results ([6c442fe](https://github.com/mrclrchtr/supi/commit/6c442fecc0493638e4d091088ccc841d2c75c042))
* **supi-code-intel:** preserve positional data in code_inspect ancestry rendering ([736ff09](https://github.com/mrclrchtr/supi/commit/736ff096b08e6a72f6358963399f442de3219861))
* **supi-code-intel:** redirect section mode to orientation when no target is available ([991a083](https://github.com/mrclrchtr/supi/commit/991a083869cca7d21bd88b61653aedceded9079c))
* **supi-code-intel:** refine disambiguation anchors, stabilize targetId ([c7e7ee5](https://github.com/mrclrchtr/supi/commit/c7e7ee596f7780d5447d99f76c7c1ec441f7b92c))
* **supi-code-intel:** refuse declaration anchors for code_graph and code_context callees ([da4e31b](https://github.com/mrclrchtr/supi/commit/da4e31be178fcf3628cfe578432536fbee24284e))
* **supi-code-intel:** remove dead tests for removed refactor operations ([52403d0](https://github.com/mrclrchtr/supi/commit/52403d07721ca543f58c19e8f010e58312c1ee2a))
* **supi-code-intel:** remove invalid kind values from code_resolve schema ([1afb121](https://github.com/mrclrchtr/supi/commit/1afb121c3c7391c6f7d1203822d5043840482cbc))
* **supi-code-intel:** rename code_graph path param to scope for consistency ([15f2d04](https://github.com/mrclrchtr/supi/commit/15f2d04d4f401e4538d07639f31cdab32a30b27c))
* **supi-code-intel:** replace AST file cap with ripgrep pre-filter ([4676a91](https://github.com/mrclrchtr/supi/commit/4676a9155d082466e7d7142e2897430439930669))
* **supi-code-intel:** replace filesystem walk with ripgrep pre-filter in call-site search ([ce8aa63](https://github.com/mrclrchtr/supi/commit/ce8aa635ad0c1b7363b28a491363ff88b7d7ef22))
* **supi-code-intel:** scope-based context, test discovery fallback, resolve token waste ([4c31dcd](https://github.com/mrclrchtr/supi/commit/4c31dcd70839c59cf8a5fcfc9193aef9f9be3db1))
* **supi-code-intel:** shorten AST-call output note and sync docs/schema/tests ([195781c](https://github.com/mrclrchtr/supi/commit/195781ca2f9a25aeddec55a42e66fcd9f49d237c))
* **supi-code-intel:** support file+symbol in code_graph via scoped symbol lookup ([aa85459](https://github.com/mrclrchtr/supi/commit/aa85459570cc77b7cc8155b7bf479094820e0d45))
* **supi-code-intel:** unbrittle surface — narrow to solid, finish tests+call-sites ([0b5339e](https://github.com/mrclrchtr/supi/commit/0b5339e61b6f3b71727c29381e03b4b12c17db95))
* **supi-code-intel:** unify likely-test discovery across tools ([b952b6f](https://github.com/mrclrchtr/supi/commit/b952b6f096c58db1dac2368952459161ec30e74d))
* **supi-code-intel:** unify test-analysis contract and provenance across tools ([43dd5bd](https://github.com/mrclrchtr/supi/commit/43dd5bd1377cdf857e61b18fb3e03155900ced6d))
* **supi-code-intel:** use character-based hover truncation in code_context ([9fbbdd4](https://github.com/mrclrchtr/supi/commit/9fbbdd4300e6601c459498b92f76401910156b9a))
* **supi-lsp:** prevent unhandled promise rejections in client and transport ([2568994](https://github.com/mrclrchtr/supi/commit/2568994cdae956b9709559c1a4712835385e57d9))
* **supi-lsp:** scope diagnostic injection to project root directory ([debd33a](https://github.com/mrclrchtr/supi/commit/debd33a1031bb6777364170db6a1a4f893c1bd83))
* **supi:** deduplicate shared types, remove hollow alias layer ([d4c93b0](https://github.com/mrclrchtr/supi/commit/d4c93b0f17c11af451040d1eb5a767a2eaef2551))


### Code Refactoring

* **supi:** consolidate install surface under code-intelligence ([4a184bf](https://github.com/mrclrchtr/supi/commit/4a184bf46e690c4a7125c0b19e5d266d14e3bb95))

## [1.16.1](https://github.com/mrclrchtr/supi/compare/v1.16.0...v1.16.1) (2026-06-26)


### Bug Fixes

* **deps:** update commitlint monorepo to v21.1.0 ([99040bb](https://github.com/mrclrchtr/supi/commit/99040bbc7ab5f57c90da2927a3ebd36421c63a1c))
* **deps:** update dependency @biomejs/biome to v2.5.1 ([ce9a3b6](https://github.com/mrclrchtr/supi/commit/ce9a3b69ec9dbe89f5821ab7a59593685b805a38))
* **deps:** update dependency vscode-languageserver-protocol to v3.18.1 ([e0d02e3](https://github.com/mrclrchtr/supi/commit/e0d02e3abf1409211833941e6011a6d47d29b0b5))
* **deps:** update pnpm to v11.9.0 ([cb46f61](https://github.com/mrclrchtr/supi/commit/cb46f6130ec5562a810a16e052862c5826f0f410))

## [1.16.0](https://github.com/mrclrchtr/supi/compare/v1.15.0...v1.16.0) (2026-06-25)


### Features

* **supi-context:** add supi_context agent tool gated on config ([86037b1](https://github.com/mrclrchtr/supi/commit/86037b15634723766d937a9bc2e2e841c95f1e75))


### Bug Fixes

* **config:** remove redundant supi- prefix from section keys ([4902301](https://github.com/mrclrchtr/supi/commit/49023015dc674eb25c2c2fb32d2decc337f782ad))

## [1.15.0](https://github.com/mrclrchtr/supi/compare/v1.14.3...v1.15.0) (2026-06-23)


### Features

* **supi-web:** collapse tool output by default, expand for full text ([531205a](https://github.com/mrclrchtr/supi/commit/531205ad7466152530081d787769b62db33dd882))


### Bug Fixes

* **supi-web:** align tool behavior with pi guidance ([6dcf683](https://github.com/mrclrchtr/supi/commit/6dcf683a7e0701b553ea8662b93a7709236a5ff8))


### Performance Improvements

* **supi-web:** compress tool guidance, truncation, and search output ([7918134](https://github.com/mrclrchtr/supi/commit/79181341064d9806762ca71d6a72555b0c0ec62b))

## [1.14.3](https://github.com/mrclrchtr/supi/compare/v1.14.2...v1.14.3) (2026-06-23)


### Bug Fixes

* **deps:** update vscode-languageserver-node ([e9c5ff2](https://github.com/mrclrchtr/supi/commit/e9c5ff2688bb966677bdab2f434ecf805c176319))
* **supi-ask-user:** align tool behavior with pi guidance ([669e7de](https://github.com/mrclrchtr/supi/commit/669e7de291f60a92dfbe6a5f4f077dee9d11a93e))
* **supi-ask-user:** clarify recommendation semantics in guidance and error messages ([60d5a96](https://github.com/mrclrchtr/supi/commit/60d5a96e57b8267dafb1800c23ea1c25911e1ef6))

## [1.14.2](https://github.com/mrclrchtr/supi/compare/v1.14.1...v1.14.2) (2026-06-22)


### Bug Fixes

* **build:** skip unused tree-sitter native build on Node 24 ([c46ad6c](https://github.com/mrclrchtr/supi/commit/c46ad6c0f3ee34c1ca4a161f4a3c2a514b679511))
* **deps:** deduplicate pi packages in lockfile ([a43b829](https://github.com/mrclrchtr/supi/commit/a43b82904a96e0b6e54aded349ec669b1de6ba61))
* **deps:** update dependency @davisvaughan/tree-sitter-r to v1.3.0 ([63070db](https://github.com/mrclrchtr/supi/commit/63070db017275bde5de37a0197a5878b312262fc))

## [1.14.1](https://github.com/mrclrchtr/supi/compare/v1.14.0...v1.14.1) (2026-06-19)


### Bug Fixes

* **scripts:** add -L to find in pack-staged for broken symlinks ([7400098](https://github.com/mrclrchtr/supi/commit/7400098c7f79f605430ac2c582c427ade3825698))

## [1.14.0](https://github.com/mrclrchtr/supi/compare/v1.13.0...v1.14.0) (2026-06-18)


### Features

* **supi-ask-user:** redesign form UX and result contract ([418552f](https://github.com/mrclrchtr/supi/commit/418552fdf04487adcc07989a55b66d7feb69a8ed))
* **supi-core:** redesign progress widget as two-line layout ([ee30cde](https://github.com/mrclrchtr/supi/commit/ee30cde868fdc1be3d392be27ab302ab18d56515))
* **supi-extras:** trigger skill autocomplete on $ ([f146556](https://github.com/mrclrchtr/supi/commit/f146556ced0df692c9e03ae016e93890791f11df))


### Bug Fixes

* **supi-core:** add missing ./report export to pack-staged test ([84f3d74](https://github.com/mrclrchtr/supi/commit/84f3d74362f60b8286e7aaac7dffe0ba565785a7))

## [1.13.0](https://github.com/mrclrchtr/supi/compare/v1.12.1...v1.13.0) (2026-06-17)


### Features

* **supi-core:** add footer contribution registry with TCH display ([336e9a9](https://github.com/mrclrchtr/supi/commit/336e9a998190d61751dbb5ad466fadc379194717))

## [1.12.1](https://github.com/mrclrchtr/supi/compare/v1.12.0...v1.12.1) (2026-06-15)


### Bug Fixes

* **supi-web:** make CONTEXT7_API_KEY optional, drop context7-sdk ([8ef9ad8](https://github.com/mrclrchtr/supi/commit/8ef9ad821e45b34034057b323ecbe3084f0ca2ac))
* update biome config for v2.5.0 breaking changes ([1fb1ce8](https://github.com/mrclrchtr/supi/commit/1fb1ce8f4093db173f5b856acfb7bb2b4196c385))

## [1.12.0](https://github.com/mrclrchtr/supi/compare/v1.11.3...v1.12.0) (2026-06-07)


### Features

* **supi-ask-user:** increase max questions from 4 to 10 ([58b04c8](https://github.com/mrclrchtr/supi/commit/58b04c80d5ce99b7734d855f815bbfef7930350a))
* **supi-ask-user:** make discuss always available with text input ([a6bc44e](https://github.com/mrclrchtr/supi/commit/a6bc44ed6d548bfebc08e719844aee35e7f002b1))

## [1.11.3](https://github.com/mrclrchtr/supi/compare/v1.11.2...v1.11.3) (2026-06-07)


### Bug Fixes

* **supi-lsp:** handle vscode-languageserver-types v3.18.0 type widenings ([493b2a7](https://github.com/mrclrchtr/supi/commit/493b2a76a5d04acc723c45b04290696caee64980))

## [1.11.2](https://github.com/mrclrchtr/supi/compare/v1.11.1...v1.11.2) (2026-06-06)


### Bug Fixes

* **deps:** update dependency vscode-jsonrpc to v9 ([7c0ca28](https://github.com/mrclrchtr/supi/commit/7c0ca289a2564f6ee51a606926265413bd5e0f13))

## [1.11.1](https://github.com/mrclrchtr/supi/compare/v1.11.0...v1.11.1) (2026-06-01)


### Bug Fixes

* **supi-review:** auto-steer reviewer when it stops without calling submit_review ([a588ff4](https://github.com/mrclrchtr/supi/commit/a588ff4f422b6ec6453de6656b3526f766923ef2))

## [1.11.0](https://github.com/mrclrchtr/supi/compare/v1.10.0...v1.11.0) (2026-05-31)


### Features

* **supi-review, TNDM-40PB8Y:** add in-app preview inspector ([7486716](https://github.com/mrclrchtr/supi/commit/7486716794fcace44f03235372c688afa7633ba5))
* **supi-review, TNDM-C4VKYH:** redesign review triage contract ([976763f](https://github.com/mrclrchtr/supi/commit/976763f92a9a95ca2c2f07cac2e62595527d2b41))
* **supi-review, TNDM-SA72H8:** brief-select instruction blocks ([223c7be](https://github.com/mrclrchtr/supi/commit/223c7be4e5c8e1d79956f95c5331f609d8a51587))
* **TNDM-TETRM4:** add expandable ask_user history review ([ec129ca](https://github.com/mrclrchtr/supi/commit/ec129ca77869e80952380384a056115909bfc056))


### Bug Fixes

* **supi-review:** add review failure diagnostics ([89fb8ac](https://github.com/mrclrchtr/supi/commit/89fb8ac437768130ed2646ae07a82f226cf7b805))
* **supi-review:** clarify Verify findings instruction for code reinspection ([18bfd89](https://github.com/mrclrchtr/supi/commit/18bfd8964c679e798f21bb08b9f245848c00d9eb))
* **supi-review:** format review item fields consistently ([7698fa9](https://github.com/mrclrchtr/supi/commit/7698fa9575715f8b5c1ee44f190207417c040f4d))

## [1.10.0](https://github.com/mrclrchtr/supi/compare/v1.9.1...v1.10.0) (2026-05-25)


### Features

* **supi:** add planner-backed code_refactor workflow ([3ff0f48](https://github.com/mrclrchtr/supi/commit/3ff0f488eed563dc2067f6401e0e420347f841fa))

## [1.9.1](https://github.com/mrclrchtr/supi/compare/v1.9.0...v1.9.1) (2026-05-25)


### Bug Fixes

* **supi-lsp:** bundle typescript and ignore in published tarball ([c301a41](https://github.com/mrclrchtr/supi/commit/c301a41fa6bca0a353e64dd9682d65ae6a3bd60d))

## [1.9.0](https://github.com/mrclrchtr/supi/compare/v1.8.1...v1.9.0) (2026-05-25)


### Features

* **supi-review:** emit events and show title icons on brief/review completion ([2b932a0](https://github.com/mrclrchtr/supi/commit/2b932a02a852d8724bffa87fb7571cb5dc25ff09))

## [1.8.1](https://github.com/mrclrchtr/supi/compare/v1.8.0...v1.8.1) (2026-05-25)


### Bug Fixes

* **biome:** resolve CI lint and format errors across packages and scripts ([3aa2bab](https://github.com/mrclrchtr/supi/commit/3aa2bab75eaadec15ada6fb021fee12d8ad4ef9e))
* **scripts:** handle cyclic devDep symlinks in packaging pipeline ([c5b8c24](https://github.com/mrclrchtr/supi/commit/c5b8c2407194ca7f3d658ff2130a85902bd19ce3))
* **scripts:** recursively clean nested devDep symlinks to avoid cp cycles ([789e219](https://github.com/mrclrchtr/supi/commit/789e2193f2fe627eb7c37569a760ecbc08d9a8de))
* **supi-code-intelligence:** fix type errors in test files ([3783f34](https://github.com/mrclrchtr/supi/commit/3783f342b175f90257d6e0c59c303b757d2a2761))
* **supi:** restore verify for shared test-utils consumers ([34dd420](https://github.com/mrclrchtr/supi/commit/34dd4202e8d78e1e32ee3c7202692272af1477a4))


### Performance Improvements

* **supi:** 60% faster vitest suite with threads pool, fs cache, and concurrent tests ([b6a9763](https://github.com/mrclrchtr/supi/commit/b6a9763235bd8bc46273e6b7c720d42ffc31ff7e))

## [1.8.0](https://github.com/mrclrchtr/supi/compare/v1.7.0...v1.8.0) (2026-05-25)


### Features

* **code-intelligence:** add substrate adapters ([f9d1df3](https://github.com/mrclrchtr/supi/commit/f9d1df339fcf1cfd4f1bedca475e4bfc92370386))
* **supi-review:** add v key to view full reviewer prompt in pager ([94c7dc0](https://github.com/mrclrchtr/supi/commit/94c7dc0fbf5bdc864a14c8eb394e2597928a9d1f))
* **supi-review:** replace bulk inline diffs with compact packet and on-demand snapshot tools ([45ffb02](https://github.com/mrclrchtr/supi/commit/45ffb02596d7e5451fc679271a37fcaaba5e93ba))
* **supi:** add install-all script with global and project-local support ([2b58c6b](https://github.com/mrclrchtr/supi/commit/2b58c6bdb9ef891c6f3c51aa371bcf392d8e8e8c))


### Bug Fixes

* **ask-user:** wrap long form text instead of crashing on overwidth lines ([c6d89b8](https://github.com/mrclrchtr/supi/commit/c6d89b873b5b6ef008b03d65c461279a9fdf851a))
* **code-intelligence:** use ripgrep -F for literal pattern search, surface regex hint on no-match ([f97187f](https://github.com/mrclrchtr/supi/commit/f97187fb02e7083216107e4aa2549b80ecec4f40))
* **pack-staged:** resolve bundled deps missing from pnpm-hoisted node_modules ([b4ced84](https://github.com/mrclrchtr/supi/commit/b4ced841dc3923b11589029dc5915939e34f628b))
* **supi-lsp:** align e2e-smoke test expectations with tool descriptions ([b8d8a67](https://github.com/mrclrchtr/supi/commit/b8d8a67767cd2a192372377f923780cd05ff997b))
* **supi-review:** populate ReviewPacket fields after interface restoration ([2f7555a](https://github.com/mrclrchtr/supi/commit/2f7555aae9eab91792498bb55bba5058e5a42888))
* **supi-review:** sync consumers with simplified ReviewPacket type ([095c453](https://github.com/mrclrchtr/supi/commit/095c453b3ed2cf0940f47e6381466604bb3949ee))

## [1.7.0](https://github.com/mrclrchtr/supi/compare/v1.6.0...v1.7.0) (2026-05-24)


### Features

* **code-intelligence:** split code_intel into focused tools ([ebe7bdc](https://github.com/mrclrchtr/supi/commit/ebe7bdc75c8ebe4c910efc4b95ed2adafd67563f))
* **core:** add shared tool-spec/registration framework ([f624de6](https://github.com/mrclrchtr/supi/commit/f624de6d7898fa2318e56b8f3ddb5281fe202c0b))
* **supi-review:** add file overview, skip annotations, calibration, smart follow-up ([456d8f7](https://github.com/mrclrchtr/supi/commit/456d8f7b50232ecb5257aaee0fe64001e92b252f))
* **supi-review:** bump brief synthesis thinking level to xhigh ([d2e4a39](https://github.com/mrclrchtr/supi/commit/d2e4a39ab35b3c9784e4823a10b8ed445fcbe404))


### Bug Fixes

* **lsp:** add timeout guard for exit notification flush ([4dc3be8](https://github.com/mrclrchtr/supi/commit/4dc3be889b50fc9f3a6fdf55f7af8cce39dde0e9))
* **lsp:** avoid vscode-jsonrpc shutdown noise ([c37ef54](https://github.com/mrclrchtr/supi/commit/c37ef5458c3235318f50130d21b22d941d73a542))
* **test:** mock spawnSync in web.test.ts to prevent CI flake ([784967b](https://github.com/mrclrchtr/supi/commit/784967bade2cf5fcee223942101faa5bdc41a8ec))
* **test:** update pack-staged bundledDependencies assertion for vscode-* ([0982c24](https://github.com/mrclrchtr/supi/commit/0982c24cde62d712c88178bdfbce081b42d37ab4))

## [1.6.0](https://github.com/mrclrchtr/supi/compare/v1.5.0...v1.6.0) (2026-05-22)


### Features

* **supi-review:** show reviewer prompt preview in colored confirmation dialog ([d6e4edd](https://github.com/mrclrchtr/supi/commit/d6e4edd8511fd57c39670dc2cec5ffa512119c76))


### Bug Fixes

* **ci:** use GitHub App token for release-please ([4d61d69](https://github.com/mrclrchtr/supi/commit/4d61d6955077c8d64dee20a7507303b8e2e64d5d))

## [1.5.0](https://github.com/mrclrchtr/supi/compare/v1.4.0...v1.5.0) (2026-05-21)


### Features

* **supi-ask-user:** add per-option notes to choice questions ([98f81bb](https://github.com/mrclrchtr/supi/commit/98f81bb378e255d86d7c95b3d5aff38c3c3d1fae))
* **supi-ask-user:** forward Ctrl+O to PI when overlay is open ([2a071e5](https://github.com/mrclrchtr/supi/commit/2a071e583958b2105b625dee08a9b6e38a8f37a5))


### Bug Fixes

* **lsp:** use partial core API mocks in unit tests ([c8fd85a](https://github.com/mrclrchtr/supi/commit/c8fd85a50fbb7d40e15c9df6616d7ca880b365b8))
* **packaging:** bundle meta-package runtime deps ([252b83b](https://github.com/mrclrchtr/supi/commit/252b83bd87f7f5b1ab4db7fc052bfa876364f575))
* **supi-ask-user:** wrap choice descriptions across multiple lines ([6aa8305](https://github.com/mrclrchtr/supi/commit/6aa8305728172732c0ae21dcfdaee8bdbbcf0944))

## [1.4.0](https://github.com/mrclrchtr/supi/compare/v1.3.1...v1.4.0) (2026-05-21)


### Features

* **supi-claude-md:** hide improver and revision skills from auto-invocation ([a5a563d](https://github.com/mrclrchtr/supi/commit/a5a563dc921ec218406ab85cb5f1879e76915758))
* **supi-context:** add guideline source attribution and per-tool snippet breakdown ([f71e3a1](https://github.com/mrclrchtr/supi/commit/f71e3a11d9888c358de43f90dbe13ba4810ee516))
* **supi-context:** add tool definition breakdown with full mode support ([86b66f3](https://github.com/mrclrchtr/supi/commit/86b66f3a15c82c074aa0543fa53bfa733846d55a))
* **supi-context:** redesign context usage report ([2b859af](https://github.com/mrclrchtr/supi/commit/2b859aff0ab6e3c0a20858ca58c51d842815edb1))
* **supi-context:** show instruction files, guideline details, and file origins ([c5574dd](https://github.com/mrclrchtr/supi/commit/c5574ddf23fde45ecbe2bedeac4340461298654b))
* **supi-extras:** add model-effort-colors footer extension ([5f31b99](https://github.com/mrclrchtr/supi/commit/5f31b99c275ccbe964b47cbaebeb18168c3496fe))
* **supi-review:** redesign around brief-driven review pipeline ([a28cf79](https://github.com/mrclrchtr/supi/commit/a28cf7987b47986ce4cb6f6c0b90e243a2a8b2a7))


### Bug Fixes

* **lsp:** harden request handling and config scope recovery ([a26aa91](https://github.com/mrclrchtr/supi/commit/a26aa91bef7aed419acb0b52ecab2a9cdb947395))
* **lsp:** normalize session path handling ([5146b2e](https://github.com/mrclrchtr/supi/commit/5146b2e3d4caa2ecd305a8ee29eb380d7c5e0d02))
* **pi:** tighten upgrade follow-up typings ([d7d4201](https://github.com/mrclrchtr/supi/commit/d7d4201ed59ab8ba549ef967c41784a44f7affb5))
* **pi:** upgrade framework deps and restore typecheck ([983de3c](https://github.com/mrclrchtr/supi/commit/983de3cce97f29ac0cd2f2eeec9b42c12693e458))
* **supi-ask-user:** wrap note text in renderNoteStatus to prevent TUI overflow crash ([f92cc17](https://github.com/mrclrchtr/supi/commit/f92cc17de3e990ab85397d5788711c419cb924f0))

## [1.3.1](https://github.com/mrclrchtr/supi/compare/v1.3.0...v1.3.1) (2026-05-17)


### Bug Fixes

* reference bundled pi dependency extensions in pi.extensions manifests ([ced114c](https://github.com/mrclrchtr/supi/commit/ced114c24ff68ca9995828664a5d1bbf6d88a672))

## [1.3.0](https://github.com/mrclrchtr/supi/compare/v1.2.0...v1.3.0) (2026-05-17)


### Features

* adopt explicit /api and /extension package surfaces across all published packages ([dc4dedf](https://github.com/mrclrchtr/supi/commit/dc4dedf664fa31a53c15bfe6c5592bd7a3e3c448))

## [1.2.0](https://github.com/mrclrchtr/supi/compare/v1.1.3...v1.2.0) (2026-05-17)


### Features

* **supi-claude-md:** remove re-injection after x turns ([0406c8d](https://github.com/mrclrchtr/supi/commit/0406c8d888133a807e462a14ccc59cd60cfb4565))


### Bug Fixes

* mark meta-package peer dep as optional to prevent koffi build failure ([af9564b](https://github.com/mrclrchtr/supi/commit/af9564bda3e8ae9b75a93a3d9aa4bb25735c88e1))

## [1.1.3](https://github.com/mrclrchtr/supi/compare/v1.1.2...v1.1.3) (2026-05-17)


### Bug Fixes

* mark pi-provided peer deps as optional via peerDependenciesMeta ([d9565c3](https://github.com/mrclrchtr/supi/commit/d9565c3341b0e1eca6a5afc8b4569fe560946cb5))

## [1.1.2](https://github.com/mrclrchtr/supi/compare/v1.1.1...v1.1.2) (2026-05-17)


### Bug Fixes

* **ci:** expand '.' to workspace packages in publish-released ([53f8553](https://github.com/mrclrchtr/supi/commit/53f8553c192b07fc9b54ebc0864af219452ce361))
* **ci:** sort imports alphabetically in publish-released ([9992982](https://github.com/mrclrchtr/supi/commit/99929829af9ac45479a7d74e9e230e1dabd24e46))

## [1.1.1](https://github.com/mrclrchtr/supi/compare/v1.1.0...v1.1.1) (2026-05-17)


### Bug Fixes

* **ci:** skip private packages in publish-released ([96697f3](https://github.com/mrclrchtr/supi/commit/96697f3c4a7165cdc98113d7d99877f4f66a6e49))

## [1.1.0](https://github.com/mrclrchtr/supi/compare/v1.0.0...v1.1.0) (2026-05-17)


### Features

* **code-intel:** ship bundled analysis improvements ([47ed970](https://github.com/mrclrchtr/supi/commit/47ed9704bd47da62aaf00a20bc13e5e12448a074))


### Bug Fixes

* **ci:** align release-please config coverage check with single-root config ([22ce1f8](https://github.com/mrclrchtr/supi/commit/22ce1f809e27abe7778a3c43642b35657f0d4849))
* resolve pre-existing test failures in pack-staged and concurrency guard ([747b788](https://github.com/mrclrchtr/supi/commit/747b788e2a7cc8bdb4975e55b20363fbcaf6bf46))
