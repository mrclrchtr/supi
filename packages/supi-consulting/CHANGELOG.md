# Changelog

## [23.0.0]

- Consultation results show the selected model even when the consultation fails.

## [21.0.0]

- **Breaking:** Global **Consulting** settings now follow Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [20.0.0]

- **Breaking:** a project's `consulting.additionalDirectories` applies only in a trusted project. Before, a project that Pi trusted without asking could grant the Consulting agent extra directories. A project counts as trusted when Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; Pi trusts a project with only `.pi/supi/` without asking. Otherwise your global directories apply and Pi warns once per session. For `consulting.agentToolEnabled`, an untrusted project can only turn it off. To keep project values in your own repository, run `/trust` in it once, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753)).

## [18.0.0]

- The system prompt no longer repeats the `consulting_run` selection cases from the tool description.
- The `consulting_run` guideline no longer repeats that the agent does not see this conversation; the tool description says it.

## [17.0.0]

- **Breaking:** The Consulting agent can now run commands and change files. Antigravity's `gemini-4-hydrogen` models drop the previous read-only tools for listing and searching directories and for reading URLs, so new Consultations select `read_file`, `edit_file`, `write_file`, `run_command`, `manage_task`, `search_web`, and `finish`, and the Isolated Antigravity Home allows commands. The selected workspace and every additional directory are writable; Antigravity's terminal sandbox limits command writes to them and the temporary directory, but its file tools can still create new files elsewhere; the agent is instructed to change files only when the request asks for it. **Migration:** Expose the workspace (`workspace: true`) and configure additional directories only for Consultations you trust to change them, and commit or stash work you want to keep. Existing Conversation Handles are rejected; start a new Consultation.
- **Breaking:** The **Additional read-only directories** setting is now **Additional directories**, stored as `consulting.additionalDirectories`. The old `consulting.additionalReadOnlyDirectories` key is ignored, because it granted only reads and the agent can now change these directories; while it remains, Pi warns at session start or reload. **Migration:** Add each directory the agent may read and change to `consulting.additionalDirectories`, then remove the old key.
- Pages fetched with a successful `curl` or `wget` command now count as web use and as observed sources, because the `gemini-4-hydrogen` models have no URL-reading tool. Source matching ignores URL fragments, so a cited `…/api#section` matches the fetched `…/api`.
- When Antigravity ends a Consultation without an answer because an action needed approval, the failure now reports `approval-required` with that cause instead of only a missing structured answer. Its Debug event uses the `execution` failure category.
- File calls in additional directories no longer report workspace use, so they no longer trigger the warning that workspace use produced no observed workspace path. Files in additional directories that the agent lists as workspace evidence are omitted without a warning.
- Long workspace Consultations no longer fail with `event-limit` after about 500 stream events. The cap is now 4,096 events; the run timeout and output-size limits still bound each Consultation.
- Failure details and Debug events now include `toolCallsByOperation`, the started tool calls counted by operation category (`command`, `file-read`, `file-write`, `web-read`, `browser`, `mcp`, `other`), so a limit failure shows what the agent was doing.
- The failure diagnostic `deniedFileAccessOutsideReadRoots` is now `deniedFileAccessOutsideApprovedRoots`, in failure details and Debug events, because the approved directories are no longer read-only.
- `consulting_run` now appears in the default system prompt's tool list and rules, and its description names when to consult: before committing to a non-trivial plan or a hard-to-reverse design decision, after two failed attempts, and before declaring a larger task done. It also says that a Consultation is slow and costly and should be skipped for routine work. Expect agents to start Consultations on their own more often ([#592](https://github.com/mrclrchtr/supi/issues/592)).
- The `model` parameter of `consulting_run` now says what each available model is for, from quick checks (`low`) to the hardest problems (`xhigh`), and that higher reasoning levels are slower and cost more.
- `consulting_run` now declares `destructiveHint: true` for permission extensions that read `pi.getAllTools()`.
- Consulting now offers the Antigravity `gemini-4-hydrogen-low`, `-medium`, `-high`, and `-xhigh` models instead of the retired `gemini-3.8-flash-*` and `gemini-3.1-pro-high` models. This removes the warning that no supported curated Antigravity model is available. Conversation Handles created with a retired model are rejected; start a new Consultation instead.

## [15.0.0]

- In RPC, the footer shows a static `⠋` while Consulting checks agent availability at session start, instead of sending a `setStatus` record about every 80 ms. The TUI animation is unchanged.

## [14.0.0]

- The SuPi footer shows the Consulting icon (`✦`, or its spinner while checking) before the model name instead of at the end of the stats line.

## [13.0.0]

- Warns once per session start or reload when the global or project configuration still has the ignored `antigravity` section. The warning names `consulting.agentToolEnabled`, its effective value, and how to keep an old disabled setting ([#466](https://github.com/mrclrchtr/supi/issues/466)).

## [12.0.0]

- `consulting_run` now declares tool annotations that mark it as open-world and not read-only, for permission extensions that read `pi.getAllTools()` ([#582](https://github.com/mrclrchtr/supi/issues/582)).

## [11.3.0]

- Added package-specific release notes for bounded agent consultations.
- Consultations now use an explicit read-only Antigravity tool selection for web search, direct URL reading, and workspace inspection, with structured completion and observed source evidence.
- Follow-ups that ask the agent not to use tools no longer fail with an unverifiable answer.
- Reading cached web pages no longer reports workspace use or a misleading workspace warning.
- Requires Antigravity CLI `1.4.9` or newer. Start a new Consultation after upgrading: existing default-agent Conversation Handles cannot gain the new tools; they are rejected before process startup, retired, and recorded as `info`-level `consultation.rejected` Debug events instead of errors.
