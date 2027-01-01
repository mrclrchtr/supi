# Changelog

## [23.1.0]

- `agent_run` can now start more than four tasks in one call when the session has enough free slots. If the batch does not fit, the error reports how many tasks can start.

- Pi now counts delegated model usage when tasks finish, even before background results are collected. `/session` shows it under the models used.

## [23.0.0]

- If you return to a foreground `agent_run` call before its result, you can continue the conversation from its previous checkpoint once the turn ends.

- Canceling setup for a new agent worktree now stops the dependency bootstrap process tree instead of just its shell.

- The `general` and `full` agents now check uncertain scope before editing and report a smaller alternative when the work exceeds the assignment.

- Returning to a point before collection keeps background results available through `agent_result`. Collect them before continuing the conversation.

- Agent calls and completion notices show short batch IDs. Task rows highlight the model.

- `agent_result` no longer queues redundant completion notices while waiting for the whole batch or storing its results.

- Agent Runs with Codemode now get a hint to locate relevant symbols or headings and return only the excerpts needed.

## [22.0.0]

- `agent_result` now returns structured progress for pending tasks and results for completed tasks, including whether results were already collected ([#889](https://github.com/mrclrchtr/supi/issues/889)).

- Isolated `agent_run` tasks now inherit the parent session’s Pi `retry` settings. Ambient profiles still use their working directory’s Pi settings ([#907](https://github.com/mrclrchtr/supi/issues/907)).

## [21.1.0]

- Agents that fail or are canceled during extension setup now release language servers they already acquired. Other sessions using the same workspace keep their server ([#881](https://github.com/mrclrchtr/supi/issues/881)).

## [21.0.0]

- **Breaking:** Global **Agent** settings, including **Plan Critique**, now follow Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.
- `/agents` now shows the model and thinking level in the run list and each run header.

## [20.3.0]

- The `general` and `full` prompts now leave verification to the task and project instructions. Both still ask agents to report checks run and skipped.
- `explore` no longer assumes that sources are exempt from a length limit. If you want a separate source list outside the limit, say so in the task.

## [20.0.0]

- When a task's final report exceeds 16,000 bytes, `agent_run` and `agent_result` save the complete report to a private temporary file, cut the shown part at a line boundary, and end it with `[Showing lines 1-N of M. Full output: <file>. Use read with offset=N+1 to continue.]`. The agent reads only the rest with `read` instead of asking the Agent Run to send it again. If it cannot be written, the notice names no file and `supi-debug` records a warning ([#763](https://github.com/mrclrchtr/supi/issues/763)).
- Files with the full `agent_run` or `agent_result` output stay readable after the session ends. SuPi reuses one file for identical output, also across sessions, so ending one session no longer deletes a file that another session was told to read. The operating system removes old temporary files ([#765](https://github.com/mrclrchtr/supi/issues/765)).
- New built-in profile `full`, off by default: its runs get what your session loads for the working directory, including your extensions with their tools and hooks, MCP, and skills, instead of a fixed tool list. They do not get `ask_user` or the agent tools. Turn it on with **Enabled** under **Agent → full** in `/supi-settings`, then `/reload`. Your own profiles can do the same with `"tools": "ambient"` and the prompt `"supi:full"`. Each run loads the extensions again, so their side effects, MCP servers, and language servers also start in the run. A run waits up to 15 seconds before its first prompt for extensions that check their tools at startup, so it gets `consulting_run` like your session. `/agents` shows the tools a run actually has. SuPi extensions that serve only you (Debug, Extras, Insights, Prompt Improver, Prompt Suggestions, Settings, `ask_user`, and the agent tools) do not load in the run, so a `full` run no longer empties your session's agent profile list or Debug events.
- `agent_run` accepts `new.sharedWorktree: true`: a writer such as `general` then runs in your current worktree in the background and beside other tasks, including other shared writers, instead of as the only foreground task. Use it when the task needs your checkout, for example a running dev server or uncommitted files. Nothing coordinates the edits, so they can collide with yours and with other agents'. Follow-ups of such a conversation stay in the shared worktree. The task result and `agent_list` mark such a conversation with "shared worktree", and `agent_list` names a conversation's own working directory, relative to yours when that is shorter.
- **Breaking:** project values of `agent.bootstrapCommand`, `agent.maxConcurrentRuns`, the `plan-critique` settings, and project Agent Profiles in `.pi/supi/agents/` apply only in a trusted project. Before, a cloned repository could set a bootstrap command that ran with your permissions, or a profile with its own system prompt and tools. A project counts as trusted when Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; Pi trusts a project with only `.pi/supi/` without asking. Otherwise your global values apply and Pi warns once per session. For `agent.agentToolEnabled`, an untrusted project can only turn it off. To keep project values in your own repository, run `/trust` in it once, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753)).
- While a Plan Critique runs, the loader shows the Plan Critic's live transcript below the spinner and follows new output, in up to two thirds of the terminal height. Ctrl+O still opens `/agents` to scroll or steer.
- The Plan Critic sees the conversation that led to the plan: your messages, the agent's text, and the agent's `ask_user` forms with your answers, but no thinking or tool output. It no longer has to search for the issue you named or guess what a short answer such as "B" refers to. A continued Plan Critic receives the messages since its last check, so decisions you made in between reach it. With a different model set for the Plan Critic, the conversation goes to that model's provider.
- The Plan Critic again receives the questions of an `ask_user` form that you canceled to start the Plan Critique, as the plan's open questions. Plans often name their open questions only in that form.
- The Plan Critic decides from the conversation what the plan needs checked. Its fixed instructions no longer prescribe a verdict or a recommended change per finding, and its `ask_user` tool no longer says what to ask you about.
- The Plan Critic no longer loads the global and project `AGENTS.md`/`CLAUDE.md` instruction files. They address the agent that writes the plan and steered the Plan Critic from outside its fixed instructions, for example to explain a question in a message you never see. Name a skill in `plan-critique.skills` to give it project standards on purpose.
- The Plan Critic's instructions tell it that you see only its `ask_user` forms, so each form has to carry its own context.
- The frame around the critique is shorter: your decisions are binding, every other open question is raised again, and the agent verifies a point before it adopts it, presents the complete plan, and implements nothing. A plan that holds no longer has to be revised.

## [19.0.0]

- The Plan Critic's `ask_user` results no longer carry `outcome: "needs_discussion"`. Unanswered questions still arrive with `answered: false`, and the result text lists them as `(unanswered)` without interpreting them ([#738](https://github.com/mrclrchtr/supi/issues/738)).

## [18.0.0]

- The `agent_run`, `agent_result`, `agent_cancel`, and `agent_list` descriptions no longer say that codemode scripts cannot call the tool. Pi's `codemode` already lists only the tools a script can call, and a measurement found no benefit in a hint ([#728](https://github.com/mrclrchtr/supi/issues/728)).
- The `agent_run`, `agent_result`, `agent_cancel`, and `agent_list` descriptions use plain words instead of SuPi glossary terms such as Run Batch, Delegation Task, Usage, and lease, and `agent_run` states the worktree rule for mutation-capable tasks in fewer words.
- The `agent_run` tool definition is about 100 tokens shorter. The parameter descriptions no longer repeat the worktree lease rules from the tool description or explain background defaults, and profile choices no longer list their web tools.
- `/supi-plan-critique` continues the earlier Plan Critic: after the agent revised the plan, the next Plan Critique on the active branch gives the latest Plan Critic only the revised plan, so it keeps its earlier check and your answers instead of asking again. Messages between the Plan Critiques do not reach it. `/supi-plan-critique fresh` starts a new Plan Critic. Each sent critique saves the Plan Critic's conversation, including tool results, in the session file; it follows branches, forks, and clones and is deleted with the session ([#659](https://github.com/mrclrchtr/supi/issues/659)).
- The Plan Critic no longer receives the questions of an `ask_user` form that you canceled to start the Plan Critique; it gets only the text of the last agent answer.
- The Plan Critic's fixed instructions are much shorter: they name its role, forbid changes, and fix what the closing message reports. How it checks the plan and what it asks you is left to the model.

- The built-in profiles name their roles in `agent_run`: `explore` for local repository lookups, not external research; `general` for implementation, investigation with a shell, and external research. `general` runs get research rules: support each claim with its source, use `gh` for GitHub when it is installed, and mark unverified claims; a research report ends with the gaps that could change the answer.
- Changing an Agent Profile's **Enabled** or **Instruction scopes** in `/supi-settings` now offers a reload when you close the screen, instead of a notice after each change.

## [17.0.0]

- New `/supi-plan-critique` command: run it after an agent proposes a plan. An independent Plan Critic with a fresh context checks the last agent answer against the code and its cited sources, asks you through the `ask_user` form about the plan's open questions, trade-offs, and anything it could not verify, and sends its closing message back to the agent inside a fixed frame: your decisions are binding, undecided questions are raised again, and the agent revises the plan without implementing it. Escape cancels, a dismissed form ends the run, and nothing is sent after a failure. The run appears in `/agents`. Set the Plan Critic's model, thinking level, codemode, and skills in `/supi-settings` under **Agent → Plan Critique**. The Plan Critic works in the real working directory and is kept from changing it by instruction only; with codemode on, its scripts may send repository content to external providers. Installing `supi-agent` adds no `ask_user` tool to your session ([#652](https://github.com/mrclrchtr/supi/issues/652)).
- `bash` calls in Delegated runs without `timeout` end after the default bash timeout (600 seconds, `bash-timeout` config section), so a hung command such as a test stuck in a loop no longer blocks the run indefinitely. The rules of `bash` in the run's system prompt name that default.
- With SuPi Debug enabled, each turn of a Delegated run records its complete system prompt as an `agent-run-prompt` Debug event at level `debug`. The prompt is raw data, so `debug` shows it only with raw access, and persisted events keep only its length.

## [16.1.0]

- The `<shell>` system prompt section that names the installed `sed` (GNU or BSD) moved to the new `@mrclrchtr/supi-pi-patches` package. Install it to keep the section in the main session: `pi install npm:@mrclrchtr/supi-pi-patches`. Delegated runs still get the section.
- Delegated runs with `bash` get three `bash` usage hints: no leading `cd` into the working directory, `jq` instead of `head` or `tail` for single-line JSON, and `--hidden` for `rg` to search hidden files and directories.
- Results of direct `bash` calls in Delegated runs keep at most 2000 characters per line; a longer line is cut and marked, with a note on how to print a part of it.
- Delegated runs with `codemode` get the Jev guidance of `@mrclrchtr/supi-pi-patches`: while `openrouter/~typesafe/jev-latest` has credentials, a Jev hint in the description of `codemode` with a short classification reference.

## [16.0.0]

- Writers can run in parallel. A task with a mutation-capable profile such as `general` that runs in its own linked worktree (`new: { profile, cwd }`) now leases that worktree and runs like a read-only task: in multi-task batches next to other writers and read-only tasks, and in the background by default in TUI and RPC. A writer in the parent's worktree or the main worktree keeps the single-task foreground rule. A batch is rejected before any task starts when two writers target one worktree, or when another session, another tool, or an orphaned SuPi lock holds it; run `/supi-agent-cleanup` for orphaned locks. A start whose only conflicts are tasks that have already returned their result, such as during a retrospective, waits up to 60 seconds for their worktrees. `git worktree list` shows the SuPi owner of a leased worktree, which is unlocked but kept when the run ends, and the task result names the writer's working directory. A lease is not a sandbox: worktrees still share Git refs, the stash, Git config and hooks, ports, and temporary directories ([#672](https://github.com/mrclrchtr/supi/issues/672)).
- `agent_run` can create the worktree for a writer: `new: { profile, worktree: { base?, branch? } }` creates a linked worktree next to the main worktree (`<main worktree>.<branch>`) on a new branch that starts at `base` (default: the parent's `HEAD`; uncommitted changes are not copied). The default branch is `supi/<task id>-<random suffix>`. The writer holds a lease from creation and runs in parallel and in the background like a writer with `new.cwd`. Set **Worktree bootstrap command** (`agent.bootstrapCommand`) in `/supi-settings` to run a command such as `pnpm install` in each created worktree first. A rejected batch removes what it created; once a task starts, the worktree and branch are kept and named in the result ([#681](https://github.com/mrclrchtr/supi/issues/681)).
- Agent Run retrospectives (opt-in via `debug.agentRunRetrospectivesEnabled`) now end with a Tool Selection answer when the run had Code Intelligence (`code_*`) or `codemode` tools: one line per moment where such a tool fit, `- <family> | <question> | <tool> | <code> | <note>`, or `- <family> | No such moment.`. Codes say why another tool answered (`not-considered`, `rule-not-followed`, `guidance-mismatch`, `other-tool-preferred`, `prior-result`, `unknown`) or why a call of the family did not settle the question (`faulty-result`, `rechecked`). `/supi-tooling-retro` asks the same question word for word, and `gather-retrospectives` counts the codes. `codemode` was not asked about before. Reports from this prompt carry `promptRevision` 6 ([#687](https://github.com/mrclrchtr/supi/issues/687)).
- `/supi-agent-cleanup` lists SuPi-marked worktrees with their owner status. For a worktree whose owner process has exited, it removes disposable workspaces and only unlocks worktrees it did not create ([#677](https://github.com/mrclrchtr/supi/issues/677)).

## [15.0.0]

- Agent Run retrospectives keep the run's tools declared and block calls instead of removing them. The system prompt and tool list stay unchanged, so models without mid-conversation system messages, such as DeepSeek, read the run from the prompt cache instead of re-reading it uncached.
- With **Debug → Enabled**, each context compaction of an Agent Run records an `agent-run-compaction` Debug event with the run, the reason, and the context size before and after, without conversation content.
- `/agents` fits the run name column to the longest name (24–64 columns), so long run names are no longer cut after about 30 characters.
- With **Debug → Enabled**, each Completion Notice of a background Run Batch is recorded as a Debug event, `sent` or `skipped` because its result was already collected, so the `debug` tool can tell whether a notice was delivered.

## [14.3.0]

- Agent Run retrospective Debug events record which tools the run started with (`metrics.availableTools`), so a tool the task did not use can be told apart from one it did not have. The retrospective prompt (revision 3) no longer asks every run to comment on Code Intelligence: a run mentions `code_*` tools only for a faulty result or when it answered a symbol question with another tool.

## [14.2.0]

- The `explore` profile now loads project instruction files (AGENTS.md or CLAUDE.md) by default, so explorers know repository facts such as the dependency layout. Global instruction files stay excluded. To restore the old behavior, set the profile's **Instructions** row in `/supi-settings` to `none`.
- Agent Run retrospective Debug events now carry `metrics` for the assessed task: wall-clock duration, turns, tool executions and errors, executions per tool name, and task-only Usage. Self-reported friction can now be compared with measured cost.
- Sessions with `bash` learn which `sed` it runs. SuPi runs `sed --version` once through the same shell as the bash tool, including `shellPath` and `shellCommandPrefix`, and adds the result as a `<shell>` section of the system prompt: GNU sed takes `sed -i 's/a/b/' file`, BSD sed (macOS default) needs `sed -i '' ...`. This replaces the hint that appeared after the first BSD sed error, which never fired with GNU sed installed. Delegated runs get the rule too.

## [14.1.0]

- The `explore` system prompt says how a length limit applies to a sourced answer: the limit covers the prose, and required sources go once into a numbered list after it. Before, runs asked for "about 900 words" with a URL on every claim could not meet both.
- Child sessions use the bundled Code Intelligence 14.1.0: `code_graph` shows the source line of each reference, `code_graph` and `code_find` show up to 50 results by default, target handles are 12 decimal digits, and nested arguments sent as JSON strings are accepted.

## [14.0.0]

- The `explore` profile gets a read-only `git` tool for diffs, history, and blame, for example `{ "args": ["diff", "main...HEAD", "--stat"] }`. It runs without a shell, admits only `diff`, `log`, `show`, `blame`, `status`, `rev-parse`, and `ls-files`, and rejects options that write files or run configured diff programs. Explorers stay read-only, so they still run in parallel and in the background. Custom profiles can add `git` to their `tools` list.
- The `explore` and `general` system prompts are rewritten for delegated work. They name the calling agent as the reader, ask for narrowed searches and confirmed paths, and say what the final message must contain. `general` now looks up the project's own format, lint, and test commands first, reads a referenced `SKILL.md` itself because skills are not loaded, and commits only when the task asks for it.
- Agent Runs with a package-owned or custom system prompt now receive the usage rules of their active tools in a `<tool_rules>` section. Before, those rules reached only profiles with `systemPrompt: "native"`.
- `code_orientation` no longer repeats instruction files an Agent Run already has. A `general` run that loads the project `CLAUDE.md` into its system prompt got the same file again from the first directory orientation ([#612](https://github.com/mrclrchtr/supi/issues/612)).
- `agent_run` guides the calling agent toward better briefs: `instructions` asks for the task boundary and for known facts as exact paths, symbols, or excerpts, and two usage rules ask it to check what it passes and to keep reading lists short. A child that receives `sharedContext` now sees it and its own task under separate headings.
- The `git` tool explains empty output per subcommand, for example `(no output: no commits matched. …)`, and says that every revision resolved while paths are not checked for existence. A rejected first argument is named, for example `Option "-c" before the subcommand is not allowed`.
- Each profile has an **Instructions** row in `/supi-settings` that sets `instructionScopes`: `none`, `project`, `global`, or `global+project`. Use it to keep a global AGENTS.md out of delegated runs. Run `/reload` to apply a change.
- The Agent Run transcript lists only the system prompts sent with a model request. Before, one `explore` run showed four "Effective system prompt" entries, including an empty one and the base prompt without extension changes ([#611](https://github.com/mrclrchtr/supi/issues/611)).
- Run activity lines show Git format arguments unquoted: `--format=%h` instead of `'--format=%h'`.

## [13.0.0]

- Background completion notices now render as a compact status line per task (`✓ edge-mail (explore) · done`) instead of the raw `[supi-agent-completion]` message with batch UUID and model instructions. Expand the notice to see each task's final message and the batch ID. The text sent to the model is unchanged.
- `agent_result` and live `agent_run` progress use a compact layout: one short row per task (`✓ edge-mail (explore) · done · claude-opus-5-5 (high) · 9 turns · 23 tools · 48.2k tokens · $0.12`) and the latest activity on its own `↳` line. Expanding adds the conversation ID and all recent activity. Collected `agent_result` and finished `agent_run` output use the same row plus a one-line output preview while collapsed and the full output when expanded.
- When a `bash` result shows a BSD sed script error (macOS `sed: 1: ...`), the first one in a session gets a one-line hint: `sed -i` needs a suffix argument, the delimiter must not occur in the pattern, and the edit tool or `gsed` are alternatives. Delegated runs and the parent session both get it.
- `agent_run` accepts `new: { profile, cwd }` to start a conversation in another worktree of the same Git repository. The child session, its instruction files, and its system-prompt cwd use that directory; project trust is inherited from the parent. Follow-ups keep the directory. Relative paths, missing directories, and directories outside the parent's repository fail preflight before any task starts. The child prompt names the directory and says it overrides any other working directory in the environment, because some providers describe the parent's cwd.
- Truncated `agent_run` batch outputs are now written to one private per-user directory, `$TMPDIR/supi-<uid>/`, instead of a new `supi-*` directory per call. Identical content reuses one file. SuPi never deletes these files; the OS temp purge does ([#597](https://github.com/mrclrchtr/supi/issues/597)).
- Child sessions use the bundled Code Intelligence 13.0.0: `code_*` evidence lists report `completeness`, `code_health` no longer reports a clean result when nothing was checked or files changed on disk, and Maven and CMake projects appear in Workspace Overviews.

## [12.0.0]

- While `agent_result` waits, its row now shows each task's live status and activity instead of a static "Waiting for Agent Run results…" line.
- Child sessions use the bundled Code Intelligence 12.0.0: `code_refactor_plan` takes per-operation scopes (`rename_symbol`, `code_action`, `source_action`), `code_find` takes a `search` selector with `scopes`, `code_inspect` takes `anchor`, and structural analysis is faster and more accurate on large files ([#583](https://github.com/mrclrchtr/supi/issues/583)).
- The `agent_*` tools now declare audited `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` annotations for permission extensions. `agent_run` is marked destructive and open-world because child sessions may get shell, edit, and Web tools ([#582](https://github.com/mrclrchtr/supi/issues/582)).

## [11.4.0]

- Agent Run retrospectives (opt-in via `debug.agentRunRetrospectivesEnabled`) now also ask about Code Intelligence (`code_*`) results that were incomplete, oversized, ambiguous, or failed, and record a `promptRevision` so older and newer reports can be told apart.

## [11.3.0]

- Agent Profiles can allow `supi-web` tools individually; `explore` and `general` allow all four. Runs receive them only when the loaded Web extension provides them, without a bundled dependency.
- Added package-specific release notes for Agent Run delegation and saved conversations.
