# Agent Run usage report

`scripts/agent-run-usage.mjs` summarizes tool use, heuristic test/typecheck/build calls, and repeated identical commands from saved Agent Runs, Plan Critic checkpoints, and local reviewer replay JSON. Use it for before/after comparisons of profile and prompt changes. It shares its session JSONL reader with [`agent-run-routing.mjs`](agent-run-routing.md).

## Usage

```bash
node scripts/agent-run-usage.mjs --since 7d
node scripts/agent-run-usage.mjs --since 7d --output /tmp/agent-run-usage.json
node scripts/agent-run-usage.mjs --since 2026-12-07T23:54:54Z --until 2026-12-14T23:54:54Z
node scripts/agent-run-usage.mjs --help
```

- `--sessions-dir <path>`: session storage; default `PI_CODING_AGENT_SESSION_DIR`, then `<PI_CODING_AGENT_DIR or ~/.pi/agent>/sessions`.
- `--audits-dir <path>`: reviewer replay storage; default `<PI_CODING_AGENT_DIR or ~/.pi/agent>/supi-review/audits`.
- `--since <date|Nd>` / `--until <date>`: keep checkpoints, result rows, and replays in the time window. Session and audit files modified before `--since` are skipped first, like `agent-run-routing.mjs`; the remaining entries are filtered by their own timestamp or reviewer `createdAt`.
- `--output <path>`: also write the JSON report.

The console and JSON reports contain only aggregate counts, profile names, and tool names. They never print command text, paths, session or artifact ids, task instructions, prompts, or tool output.

## Sources and deduplication

| Report section | Source | Unit | Deduplication key |
| --- | --- | --- | --- |
| Agent Runs | `agent_run` and `agent_result` tool-result `details.tasks[].checkpoint` | Agent Run checkpoint | `checkpointId` across all scanned session files |
| Plan Critic | custom session entry `supi-plan-critic-checkpoint` | Delivered Plan Critique checkpoint | `checkpointId` across all scanned session files |
| Reviewer replays | `supi-review-audit/v1` files in the audits directory | Reviewer replay record | `artifactId` |

- A checkpoint is analyzed once even if the same checkpoint is stored in `agent_run` and a later `agent_result`, repeated in a repeated collection, or copied into another session.
- Reviewer replay files are read only after the `--since` file-modification prefilter; records are then filtered by `createdAt` and deduplicated by `artifactId`.
- Plan Critic checkpoints are created only when a critique is delivered. Failed, canceled, or dismissed Plan Critiques without a checkpoint are absent.
- Reviewer replays are reported separately from Agent Runs and Plan Critic checkpoints. Local replay expiry and pruning still apply.

## Metrics

Each profile and the separate `plan-critic` and `reviewer` sections report:

| Field | Meaning |
| --- | --- |
| `runs` | Unique checkpoints or replay records counted in the window |
| `tools` | Model-level tool calls by tool name; a codemode script counts once as `codemode` |
| `calls.test`, `calls.typecheck`, `calls.build` | Heuristic command calls detected in executed shell commands |
| `runsWith.test`, `runsWith.typecheck`, `runsWith.build` | Runs with at least one detected call of that category |
| `repeated.extraCalls` | Extra executions of an identical command within one run (`count - 1` per repeated command) |
| `repeated.runsWithRepeated` | Runs with at least one repeated identical command |
| `shellSources.directBash` | Direct `bash` tool calls analyzed |
| `shellSources.codemodeBash` | Commands extracted from literal `command` values passed directly to `tools.bash({ command: ... })` in codemode scripts, including dynamic templates |
| `shellSources.codemodeBashDynamic` | Extracted codemode commands whose template contains an interpolation; the static parts are classified and the command is excluded from repeated-command matching |
| `shellSources.codemodeBashUnresolved` | `tools.bash` calls whose command is not a literal or static template and was not analyzed |

Coverage fields show what was skipped or missing:

| Section | Coverage fields |
| --- | --- |
| Top level | `sessions.scanned` (session files with matching mtime prefilter), `sessions.withRuns` (files contributing at least one unique run) |
| Agent Runs | `taskRows`, `checkpointOccurrences`, `duplicateCheckpoints`, `invalidCheckpoints`, `progressRows` (`starting` rows without checkpoint), `repeatedResultRows` (terminal rows without checkpoint whose `batchId` + `taskId` has a checkpoint elsewhere), `missingCheckpointRows` (terminal rows with no checkpoint found; not counted as runs), `untimedEntriesSkipped` |
| Plan Critic | `checkpointEntries`, `duplicateCheckpoints`, `invalidCheckpoints`, `untimedEntriesSkipped` |
| Reviewer replays | `records`, `invalidRecords`, `duplicatesSkipped`, `outsideWindow`, `withoutMessages` |

## Command detection heuristics

Only actual tool-call inputs are inspected. Assistant text, thinking, user and system prompts, tool results, and read files are never searched, so commands mentioned in prose or results are references, not executions.

- The Bash grammar in `supi-tree-sitter` identifies command positions, including commands in pipelines. A search such as `rg "pnpm test"`, an echo or a quoted heredoc body does not count. A shell call counts at most once per category.
- Recognized commands include common runners such as `vitest`, `node --test`, `pytest`, `tsc`, `vite build`, and package scripts beginning with `test`, `typecheck` or `build` (for example `bun run test:app:ai`). See `scripts/agent-run-usage/shell-classify.mjs` for the rules. Composite checks like `pnpm verify:ai` and `devkit land` are not expanded.
- The TypeScript parser reads Codemode syntax without executing it. It recognizes direct `tools.bash` calls with string literals, templates and literal arrays mapped to a command parameter. Templates with interpolations count only by their static parts and do not enter repeat counts.
- Repeats compare complete command strings after trimming and normalizing CRLF within one checkpoint, not across follow-ups.

## Interpretation limits

These are **call sites, not proof of execution or success**. Branches may not run, loops may run more than once, and failed calls still count. Shell wrappers, options, aliases and generated code can hide commands. Unresolved direct `tools.bash` calls are counted, but indirect helpers, `eval` and code from `store`/`load` may not be visible at all. Compare windows with the same detection rules.

Only saved checkpoints and available local replays contribute. Empty or malformed checkpoints and replays without messages do not contribute runs. Counts exclude the parent session. No tokens or cost are measured.
