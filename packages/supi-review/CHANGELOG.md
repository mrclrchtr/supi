# Changelog

## [23.1.0]

- Fix checks now distinguish a check that could not start from a reviewer’s request for a full review. After a rebase, the error identifies the affected diff and path or shows both diff sizes and their combined limit.

- With Review pilot enabled, fix checks keep unchanged advisories open without asking the agent to assess them again. Reviewers still check indirect effects and report blockers.

- After a full review, all reviewers can now check bounded fixes on a single cleanly rebased commit. They see upstream changes separately from fixes. This partial check never replaces a required full review.
- When checking an amend or rebase, reviewers now get a short description excerpt and the file path when available alongside other reviewers’ finding titles to help identify related fixes.

- You can now resume a reviewer stopped in `/agents` or with `agent_cancel` if it already received usable evidence. This includes second opinions.

- States reviews now compare the combinations of fields a writer can produce with those a reader accepts and group examples of the same defect into one finding.
- Second opinions now share a standard review brief. Use the instructions for change-specific requirements and risks.

- Standards reviews now show optional design advice in the summary instead of reporting it as a finding. The overview previews the summary so you can see the advice without triggering an automatic fix.
- Reviews now interrupt extra text or duplicate submissions after `submit_review` starts. With inspection evidence, even second opinions can retry submission automatically. A configured **Recovery model** can receive the history and incur charges if the original model cannot submit.

- Diagnose slow or empty OpenCode Go reviewer responses with `SUPI_REVIEW_PROVIDER_TRACE=1` and SuPi Debug. Request summaries compare provider timings, output limits and completion signals with Pi's result without storing message content. Match submission traces to see whether the reviewer generated a call, the tool ran, or recovery was attempted.

- Reviewers no longer receive conflicting instructions to omit fields that strict tool schemas require them to set to `null`.

- Pi now counts reviewer model usage when tasks finish, even before background results are collected. `/session` shows it under the models used.

- Review follow-ups now tell agents to omit `sharedContext` and reuse the saved context. If the assignment changes, start a fresh review.

- Review progress and receipts now show a shared model once when `current` and an explicit model ID select the same model.

## [23.0.0]

- If you return to a point between a background review's launch and collection, collect it again with `agent_result` before continuing the conversation. A running follow-up blocks another follow-up on every branch until it stops.

- If the previous checkpoint changes during a foreground review, you now get the report without a new checkpoint instead of an error.

- A resumed review that times out now releases its conversation immediately, even if it saved another interruption. Collect the background result before retrying to avoid repeating the same work.

- If a review fails or is canceled and its temporary worktree cannot be removed, the error now names the leftover worktree and a recovery command. The command also works when Git has already deregistered the worktree. Background reviews also show a warning immediately if removal fails, even when nobody collects the result. If a background review breaks off unexpectedly, `agent_result` returns an error with the finished task reports and usage instead of showing the review as still running.

- Resumed reviews show the assigned model, thinking level and any time limit. Expand the result to see the original and linked primary Review IDs when available. If a resume is active or already used, the error points you to the result instead of a fresh review.

- Additional reviewers now get a best-effort reminder to submit at 80% of their time limit. The deadline stays the same. The opt-in Review pilot reports delivery, time left, and how often a submission followed.

- Review instructions, paths, identifiers and submitted text can span multiple characters even when a provider matches the entire field against its pattern. The Review pilot counts single-character second-opinion summaries without storing the text or rejecting short reviews.

- Canceling a review now stops the dependency bootstrap process tree before releasing the worktree. If a background review leaves a worktree behind and you quit before collecting the recovery command, Pi prints it to the terminal.

- After a timeout or temporary provider outage, resume just the interrupted reviewer on the original snapshot. Collect background results first. Resuming a primary review sends saved inspection history to the currently configured reviewer provider, even if it changed. A second opinion keeps its original model even if you change or remove its slot ([#878](https://github.com/mrclrchtr/supi/issues/878), [#938](https://github.com/mrclrchtr/supi/issues/938)).

- With Review pilot on, the agent can now start a background review and all selected second opinions in one call. Each extra gets the same assignment and a separate report. Expand the compact start summary for full commit hashes, provider names and batch IDs. If one slot fails to start, you can still collect reviews that started.

- Review results highlight verdicts and models alongside change counts. Expand for the frozen target, full revisions and delivery details.

- Partial review results now distinguish verified fixes from issues, incomplete checks and required full reviews. Expand a result for the full scope and compact continuation hints.

- Reviewer provider failures now report `provider-error` rather than `unexpected-runner-failure`. Resuming skips trailing failed retries. Collecting a result no longer queues a redundant completion notice while Pi stores it.
- The agent can now verify fixes with all reviewers from one completed change review using a single reference. Each reviewer reports a separate partial result. If any checkpoint is no longer available or current, verification stops before any reviewer starts.

- The built-in `standards` reviewer now checks whether existing documentation, tool descriptions or skills contradict a new or changed workflow.

- Fix Verification shows the full escalation reason in the overview. A message-only amend now shows a warning explaining why the verdict cannot carry over, even when collapsed.

- Fix Verification can now check an amended commit against the previously reviewed tip when both share the same sole parent. It requires a review checkpoint and unchanged criteria. Unrelated edits require full review; verification remains partial.

- **Breaking:** `review_run` and `agent_result` now show a compact overview even for short or partial review reports. Update prompts and scripts that expect inline summaries or descriptions: read the full file for task summaries. For individual findings, use `read` with the private report path and each finding's 1-based `offset` and `limit` (line count), or read the whole file in pages. If the file cannot be written, check the inline report for a truncation warning. Consumers of `structuredContent` need no change.
- **Breaking:** Review scope, finding locations and reviewer reads now treat a leading `@` as part of the path. Replace `@src/file.ts` with `src/file.ts` in saved requests and instructions unless the directory is named `@src`.

- `review_run` can now use GitHub.com issue bodies or sections alongside repository files. It fetches each issue once per review with your `gh` credentials and refreshes it on follow-up. Selected text goes to reviewer providers and can be saved in your Pi session.
- Reviewers with Codemode enabled now get a hint to locate relevant symbols or headings and return only the excerpts needed.

- Review reports now explain recognized provider errors such as `ModelDeprecated` without quoting private error text. Second opinion slots show local availability, not provider health.
- Reviewers now request strict schema enforcement for `submit_review` when Pi supports it. Other models keep the existing submission format.
- In **Review** settings, override model and thinking level independently per profile. Existing model strings still work. Add any number of numbered second opinions, each with its own model, thinking level and timeout. Their default thinking level is independent of the primary. Clear the reviewer list or profile overrides for one project without changing global settings.
- **Review pilot** is off by default. When on, the agent records and launches every locally available, authorized slot for each fresh committed change review unless you explicitly limit it. Each slot can incur charges and send private repository evidence to its provider without another prompt. You can still request a standalone second opinion with the pilot off.
- The agent verifies second opinions separately and follows your normal edit permissions. Feedback covers one complete Review at a time, including unverified findings under report-only. The local pilot report compares additional and exclusive causes, coverage and reviewer costs ([#923](https://github.com/mrclrchtr/supi/issues/923)).

## [22.0.0]

- Partial checks carry verification progress forward. `agent_result` marks each review result as new or repeated on the current branch, so collecting it again does not count usage twice ([#888](https://github.com/mrclrchtr/supi/issues/888), [#889](https://github.com/mrclrchtr/supi/issues/889)).

- When a review criteria section is missing, `review_run` suggests heading paths you can copy into a retry without selecting the whole file ([#902](https://github.com/mrclrchtr/supi/issues/902)).

- Review reports and expanded details now distinguish full reassessment from eligible partial fix checks. The options apply only to the latest result on the current branch ([#905](https://github.com/mrclrchtr/supi/issues/905)).

- Ask the same reviewer to check fixes and their effects with `review_run` → `verify`. The `code-review` skill can select this for eligible change tasks. Results are partial, never a full pass. Existing calls need no changes: `continue` still reassesses the full assignment ([#890](https://github.com/mrclrchtr/supi/issues/890)).

## [21.1.0]

- Reviewers now use the calling session’s instruction file names and automatic exclusions without granting trust to the temporary workspace ([#756](https://github.com/mrclrchtr/supi/issues/756)).
- Review Follow-ups now check evidence from the current round even when a tool call reuses an ID from an earlier round ([#887](https://github.com/mrclrchtr/supi/issues/887)).
- If Git exits before reading all input, reviews now report the Git failure instead of crashing with `EPIPE`.

- A reviewer that fails or is canceled during extension setup no longer holds the review workspace’s language servers open after the last reviewer exits ([#881](https://github.com/mrclrchtr/supi/issues/881)).

## [21.0.0]

- **Breaking:** Global **Review** settings now follow Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.
- Review Follow-up call headers mark inherited task modes and Review Scope. Reports and the expanded TUI label current findings with stable `F#` references across follow-up rounds and repeated background collections. Open findings link directly to their successors (for example, `F1 → F2 · open`) without repeating unchanged titles. For `review_feedback`, use the zero-based `[taskId#position]` reference instead of `F#`.
- The `review_run` TUI hides unusual or oversized target revisions and omits the argument dump from Pi validation errors. Review Follow-ups explain how to reuse the original base without repeating the rejected revision.
- Failed Review Tasks lacking current Target Evidence show an actionable reason in the model report and expanded TUI, including collected background reviews, and failed `review_run` calls show a bounded, redacted cause. A direct Review Follow-up that submits without current Target Evidence gets one correction before failing closed. Concurrent evidence checks no longer discard accepted submissions; Reviewer failure diagnostics count only the current session's tokens instead of restored history.
- `review_run` can continue one completed reviewer task on a new target with `tasks: [{ continue: { conversationId } }]`, while fresh reviews stay the default ([#847](https://github.com/mrclrchtr/supi/issues/847), [#853](https://github.com/mrclrchtr/supi/issues/853)). Completed tasks with usable captured context include a conversation reference. A follow-up keeps the original task, scope and pinned change base for `change` tasks, leaves `state` tasks state-only, re-resolves current criteria and instruction files, reports inter-round criteria changes, reconciles every earlier finding and carried unverified obligation (`open`, `resolved`, `not_applicable`, or `unverified`), and keeps fresh siblings independent. An unverified obligation carries into the next follow-up and yields `incomplete` unless a current blocking finding yields `issues`. Collect a background Review before following up; repeated collection does not advance again, a failed, canceled or timed-out follow-up preserves the previous conversation, and a completed task that captured no usable context keeps its report without a reference, releases its predecessor for retry, and leaves siblings unaffected. Pending background advances block only on their launch branch, so a fork can continue its own branch while returning still requires collection.
- Saved reviewer conversations for follow-ups are stored in the task result details of your session file and follow your session's retention, copies and exports; they are separate from the optional seven-day Local reviewer replay (`review.auditEnabled`) and `/agents` transcripts. Follow-ups apply current project trust and fail explicitly when a required profile, source or change base is unavailable instead of falling back.
- A failed reviewer can no longer pass a review from a file list alone ([#823](https://github.com/mrclrchtr/supi/issues/823)). **Migration:** Set `review.recoveryModel` to `disabled` before upgrading unless you allow that model to inspect the repository with all reviewer tools, including `bash`, and incur the cost of a new inspection.
- Turn on **Review → Review pilot** (`review.pilotEnabled`, off by default, trusted projects only, needs **Agent tools**) to measure Reviews locally and let the agent record Finding Assessments with one combined `review_feedback` call after a complete Review. The opt-in tool adds about 450 tokens per request while the pilot is on. Run `node scripts/review-pilot-report.mjs` from a repository checkout to compare reviewer models by effective thinking level, profile and mode; no replay or Debug consent is required, and ordinary Review behavior is unchanged while the setting is off ([#860](https://github.com/mrclrchtr/supi/issues/860)). Turning the pilot off during a Review stops recording immediately, so the report may show a start without a completion ([#854](https://github.com/mrclrchtr/supi/issues/854)).
- `/agents` now shows the model and thinking level in the run list and each run header.

## [20.3.0]

- `review_run` reports workspace startup failures while you wait for reviewers and preserves Markdown section boundaries after repeated definitions.

- `review_run` now follows relative symlinks in criteria sources, including skill aliases, within the frozen snapshot ([#835](https://github.com/mrclrchtr/supi/issues/835)).
- When the review profile directory is symlinked or cannot be listed, `review_run` now identifies the directory problem instead of pointing to the profile manifests.
- Change reviews now include `standards`, `spec` and `states` profiles without project setup. A same-name project profile inherits the method unless it supplies its own instructions ([#826](https://github.com/mrclrchtr/supi/issues/826)).
- Ambiguous Markdown section errors now list matching heading paths you can use in `section`.
- Reuse project review profiles and select files or Markdown sections for each task. Reviewers receive the actual rules and full section paths from the frozen target, and change reviews flag modified rule files ([#817](https://github.com/mrclrchtr/supi/issues/817)).

## [20.0.0]

- **Breaking:** the `review_output` tool is removed. `review_run` and `agent_result` now show a report up to Pi's tool output limit (50 KB or 2,000 lines) instead of 12,000 characters, so all reports measured in past sessions fit in one result. A longer report shows its beginning, and the full report goes to a private temporary file; the result names the file and the line to continue at, and the agent reads the rest with `read`. Reports no longer expire after 30 minutes or on reload, resume, or a branch change. Every request carries about 200 fewer tokens of tool declarations. Migration: codemode scripts that called `tools.review_output` read the named file with `tools.read` instead ([#766](https://github.com/mrclrchtr/supi/issues/766)).
- **Breaking:** the `/supi-review` command is removed, together with its Planner, which suggested review tasks from the conversation. Reviews start only through the agent: ask it for a review in normal words, or install the `code-review` skill (`npx skills add mrclrchtr/supi -a pi --skill code-review`) for a standards and spec review of a branch. The settings **Planner model** (`plannerModel`) and **Planner thinking level** (`plannerThinkingLevel`) are gone; saved values are ignored, and you can delete them from the `review` section of `~/.pi/agent/supi/config.json` and `.pi/supi/config.json`. Review reports no longer have a `Provenance` line. Results of `/supi-review` in older sessions render as raw messages and no longer count for the footer indicator.
- **Breaking:** the warning about ignored project review settings is now one shared notice for all SuPi packages, naming keys as `section.key` (for example `review.bootstrapCommand`). Instruction file names for Reviewer Packets follow the same project trust rule. For `agentToolEnabled`, an untrusted project can only turn it off ([#753](https://github.com/mrclrchtr/supi/issues/753)).
- Review settings from a project's `.pi/supi/config.json` that run commands, send repository content to other services, add provider cost, or change what the agent does after a review (`bootstrapCommand`, `reviewerCodemodeEnabled`, `reviewerWebEnabled`, the models, thinking levels, and `postReviewPolicy`) apply only in a trusted project. Before, a cloned repository could set them, for example a `bootstrapCommand` that ran with your permissions. A project counts as trusted when Pi trusts it and either Pi asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`. Otherwise your global values apply, Pi shows a warning once per session, and `review_run` results name the ignored keys. `agentToolEnabled`, `auditEnabled`, and `footerIndicator` still apply from any project. To keep project values for your own repository, run `/trust` in it ([#748](https://github.com/mrclrchtr/supi/issues/748)).

## [19.0.0]

- With codemode on, the `resolves to` line that Pi appends to the `review_audit` description in every request shrinks from 416 to 197 characters (about 105 to 50 estimated tokens). The output schema is one object instead of four variants that each repeated the paging fields: `audits`, `totalAudits`, `artifactId`, `rows`, `messageIndexes`, `totalMessages`, and `messageIndex` are optional and documented with the `mode` they belong to. The returned values are unchanged; only the type that `describeTool()` shows is looser ([#727](https://github.com/mrclrchtr/supi/issues/727)).

## [18.0.0]

- The `review_run` description no longer says that codemode scripts cannot call the tool. Pi's `codemode` already lists only the tools a script can call, and a measurement found no benefit in a hint ([#728](https://github.com/mrclrchtr/supi/issues/728)).
- The `review_run` `target` description is about a third shorter and keeps the merge-base hint for branch reviews.
- The `review_run` `mode` parameter description no longer repeats the background default from the tool description.
- A Review Indicator in the footer shows the Reviews of the current session branch: running Reviews with their finished tasks (`⠋ review 1/3`), finished Background Reviews awaiting `agent_result` (`review ready`), and otherwise the Task Verdict counts of the latest Review (`review ✗1 ✓2`). It replaces the separate status lines of running Foreground and Background Reviews, and it is rebuilt from the branch after a reload, resume, or `/tree` navigation. Turn it off with **Review → Footer indicator** (`review.footerIndicator`).
- A `review_run` change task with an empty diff now names the compared range and explains the usual cause: the Review freezes the session's working directory, so work in another Git worktree must be committed and passed as `committed: { from, to: <branch> }`.

## [17.0.0]

- `bash` calls in Reviewer Sessions without `timeout` end after the default bash timeout (600 seconds, `bash-timeout` config section), so a hung command such as a test stuck in a loop no longer blocks the run indefinitely. The rules of `bash` in the run's system prompt name that default.
- With SuPi Debug enabled, each turn of a Reviewer Session records its complete system prompt as an `agent-run-prompt` Debug event at level `debug`. The prompt is raw data, so `debug` shows it only with raw access, and persisted events keep only its length.

## [16.1.0]

- The `<shell>` system prompt section that names the installed `sed` (GNU or BSD) moved to the new `@mrclrchtr/supi-pi-patches` package. Install it to keep the section in the main session: `pi install npm:@mrclrchtr/supi-pi-patches`. Reviewer Sessions still get the section.
- Reviewer Sessions with `bash` get three `bash` usage hints: no leading `cd` into the working directory, `jq` instead of `head` or `tail` for single-line JSON, and `--hidden` for `rg` to search hidden files and directories.
- Results of direct `bash` calls in Reviewer Sessions keep at most 2000 characters per line; a longer line is cut and marked, with a note on how to print a part of it.
- Reviewer Sessions with `codemode` get the Jev guidance of `@mrclrchtr/supi-pi-patches`: while `openrouter/~typesafe/jev-latest` has credentials, a Jev hint in the description of `codemode` with a short classification reference.

## [16.0.0]

- **Breaking:** `review_run` tasks no longer accept `criteriaSources`. Migration: move each entry into the task's `instructions`, naming the source and quoting the rules that apply.
- Every Reviewer Packet now carries the repository's instruction files. The workspace-root `CLAUDE.md` or `AGENTS.md` is embedded in full. The nearest one in each directory above a changed path or a `paths` entry is listed with its SHA-256, line count, whether the change modifies it, and which changed or `paths` entries it covers; Reviewers are asked to get those rules through `code_orientation` on the directory, or to read the file, before judging code there. Before, Reviewers saw instruction files only when they happened to call `code_orientation`. File names come from your `code-intelligence.instructionFileNames`; the reviewed change cannot alter them. A root instruction file above 100,000 bytes fails the Review before it starts. With **Debug → Enabled**, each `review-task` event counts how many listed files the Reviewer reached through `code_orientation`, a full `read`, or a `bash` command ([#668](https://github.com/mrclrchtr/supi/issues/668)).
- Reviewer Run retrospectives (opt-in via `debug.agentRunRetrospectivesEnabled`) now end with a Tool Selection answer when the run had Code Intelligence (`code_*`) or `codemode` tools: one line per moment where such a tool fit, `- <family> | <question> | <tool> | <code> | <note>`, or `- <family> | No such moment.`. Codes say why another tool answered (`not-considered`, `rule-not-followed`, `guidance-mismatch`, `other-tool-preferred`, `prior-result`, `unknown`) or why a call of the family did not settle the question (`faulty-result`, `rechecked`). `/supi-tooling-retro` asks the same question word for word, and `gather-retrospectives` counts the codes. `codemode` was not asked about before. Reports from this prompt carry `promptRevision` 6 ([#687](https://github.com/mrclrchtr/supi/issues/687)).
- **Breaking:** `/supi-review-cleanup` is replaced by `/supi-agent-cleanup`, which the Review and Agent extensions share. It lists every SuPi-marked worktree with its owner status, including Review Workspaces from older versions. For a worktree whose owner process has exited, it removes Review Workspaces and other disposable workspaces and only unlocks worktrees it did not create. Worktrees of a running session are reported and left alone. Migration: run `/supi-agent-cleanup` instead of `/supi-review-cleanup`, and update scripts or notes that name the old command ([#677](https://github.com/mrclrchtr/supi/issues/677)).

## [15.0.0]

- Reviewer retrospectives keep the Reviewer's tools declared and block calls instead of removing them, so the system prompt and tool list stay unchanged and the run is read from the prompt cache on every model.
- **Breaking:** in TUI and RPC, `review_run` now starts a Background Review by default. The call returns once the Review Target is frozen and any Dependency Bootstrap has finished, with a `batchId`, the task ids, and the Workspace Receipt instead of the report, so the Agent and the user can continue. One Completion Notice arrives when every Review Task is finished; the report, its Post-Review Policy, and the Reviewer Usage come from `agent_result`. `agent_cancel` stops a running Review, and the status line shows active Background Reviews. Print and JSON modes still wait for the report and reject `mode: "background"`. `/supi-review` is unchanged. Migration: pass `mode: "foreground"` to `review_run` to keep waiting for the report in the call ([#636](https://github.com/mrclrchtr/supi/issues/636)).
- The **Agent tools** setting also turns `agent_result` and `agent_cancel` off, unless the Agent extension still needs them.
- Reviewers now see the usage rules of their tools, such as when to use `code_resolve` instead of `rg`. The Reviewer Protocol replaced Pi's prompt, and with it the rules section Pi builds only for its own prompt ([#667](https://github.com/mrclrchtr/supi/issues/667)).
- Reviewer replays (`review.auditEnabled`) record the system prompts the Reviewer actually received in `trace.systemPrompts`, including sections Pi adds to the Reviewer Protocol such as `<tool_rules>` and `<shell>`. `protocolPrompt` keeps only the package-owned protocol text.
- Reviewer and Planner sessions now retry transient provider failures, such as rate limits or overload, instead of failing the Review Task, and compact their context instead of failing when it outgrows the model's context window. With **Debug → Enabled**, each compaction records an `agent-run-compaction` Debug event, so a Review that needed one can be analyzed.
- In RPC, the Foreground Review status line is sent once per progress change instead of about twelve times per second; the TUI animation is unchanged. A finished Review now removes its status entry instead of leaving an empty one ([#663](https://github.com/mrclrchtr/supi/issues/663)).
- `/agents` fits the run name column to the longest name (24–64 columns), so long run names are no longer cut after about 30 characters.
- With **Debug → Enabled**, each Completion Notice of a background Run Batch is recorded as a Debug event, `sent` or `skipped` because its result was already collected, so the `debug` tool can tell whether a notice was delivered.

## [14.3.0]

- Reviewer Run retrospective Debug events record which tools the run started with (`metrics.availableTools`), so a tool the task did not use can be told apart from one it did not have. The retrospective prompt (revision 3) no longer asks every run to comment on Code Intelligence: a run mentions `code_*` tools only for a faulty result or when it answered a symbol question with another tool.

## [14.2.0]

- Change reviews get the complete target change as a file. The Review Engine saves it as `target.diff` beside the Review Workspace, and the Reviewer Packet names it and adds the line where each changed path starts, for example `(diff line 412)`. Reviewers page it with `read`, which keeps the start of a long file. Before, a large `git diff` through `bash` returned only its last 50 KB and Reviewers fetched the start again. Binary changes take one line each.
- The Reviewer Packet states whether the configured Dependency Bootstrap ran. Without one, Reviewers looked for `node_modules` over several calls before noticing it was absent.
- Reviewer Run retrospective Debug events now carry `metrics` for the assessed task: wall-clock duration, turns, tool executions and errors, executions per tool name, and task-only Usage. Self-reported friction can now be compared with measured cost.
- Sessions with `bash` learn which `sed` it runs. SuPi runs `sed --version` once through the same shell as the bash tool, including `shellPath` and `shellCommandPrefix`, and adds the result as a `<shell>` section of the system prompt: GNU sed takes `sed -i 's/a/b/' file`, BSD sed (macOS default) needs `sed -i '' ...`. This replaces the hint that appeared after the first BSD sed error, which never fired with GNU sed installed. Reviewers get the rule too.

## [14.1.0]

- The changed-path manifest in a Reviewer Packet now lists up to 200 paths for ordinary path lengths. Before, a character budget cut a 154-file change at 102 paths and hid directories the review focused on. When paths are still omitted, the manifest names the exact Git command that lists them all.
- `review_run` warns when `from` is not an ancestor of the reviewed state, for example a base branch tip instead of the merge base. The target is unchanged, but the result and the Reviewer Packet name the merge base and say that the change also reverses commits only `from` contains. The `target` description now asks for the merge base for branch work.
- Reviewers apply a length limit from the Review Task to the summary and keep each finding as its own entry with its evidence. Before, "under 400 words" made Reviewers merge separate findings.
- Reviewer child sessions use the bundled Code Intelligence 14.1.0: `code_graph` shows the source line of each reference, `code_graph` and `code_find` show up to 50 results by default, target handles are 12 decimal digits, and nested arguments sent as JSON strings are accepted.

## [14.0.0]

- `review_run` asks callers to put the applicable criteria into each `criteriaSources` summary, quoted or closely paraphrased, and Reviewers retrieve a source only for what its summary lacks. One-line topic summaries made Reviewers read every source anyway.
- `code_orientation` no longer repeats an instruction file a Reviewer already read in full, and delivers instruction files again after a compaction ([#612](https://github.com/mrclrchtr/supi/issues/612)).
- `/supi-review-cleanup` reports one status row per workspace (`✓` removed, `✗` with the failure reason) instead of the raw `[supi-review-cleanup]` message.
- The Agent Run transcript (`/supi-agents`) of a Reviewer Session lists only the system prompts sent with a model request; before, one run could show up to four "Effective system prompt" entries ([#611](https://github.com/mrclrchtr/supi/issues/611)).

## [13.0.0]

- Reviews of a working tree with many untracked files start much faster. Their patches now come from one `git diff` instead of several Git processes per file; 205 untracked files took 0.5 s instead of 4.8 s. The repository's object store is not written.
- When a `bash` result shows a BSD sed script error (macOS `sed: 1: ...`), the first one in a session gets a one-line hint: `sed -i` needs a suffix argument, the delimiter must not occur in the pattern, and the edit tool or `gsed` are alternatives. Reviewers and the parent session both get it.
- The Reviewer protocol names the frozen Review Workspace path and says it overrides any other working directory in the environment. Providers such as `claude-code` describe the parent worktree as the working directory, so reviewers prefixed every command with `cd`.
- Reviewer child sessions use the bundled Code Intelligence 13.0.0: `code_*` evidence lists report `completeness`, `code_health` no longer reports a clean result when nothing was checked or files changed on disk, and Maven and CMake projects appear in Workspace Overviews.

## [12.0.0]

- Codemode now lists `review_output` and `review_audit` under a `review` namespace heading, so scripts can find them with `describeNamespace("review")` or `searchTools(query, { namespace: "review" })`. Every Review tool, including the Reviewer child tools, now declares audited `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` annotations, which permission extensions can read from `pi.getAllTools()` ([#582](https://github.com/mrclrchtr/supi/issues/582)).
- Reviewer child sessions use the bundled Code Intelligence 12.0.0, so AST lookups on large files are much faster and Java, Kotlin, Ruby, and JavaScript/TypeScript export and call results are more accurate. Reviewers call `code_find` with a `search` selector and `scopes`, and `code_inspect` with `anchor`.

## [11.4.0]

- Reviewer Run retrospectives (opt-in via `debug.agentRunRetrospectivesEnabled`) now also ask about Code Intelligence (`code_*`) results that were incomplete, oversized, ambiguous, or failed, and record a `promptRevision` so older and newer reports can be told apart.

## [11.3.0]

- Added opt-in `review.reviewerWebEnabled`: Reviewer investigation can use the Web tools the session provides, as untrusted support that never replaces Target Evidence.
- Added package-specific release notes for inspection-only code reviews.
