<div align="center">
  <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-processes/assets/social-preview.png" alt="SuPi Processes" width="100%">
</div>

# @mrclrchtr/supi-processes — Background Bash for Pi

Let the agent run a benchmark while it works on something else. Follow the logs yourself, then let the agent check the exit code after a notice.

| | |
|---|---|
| For | The agent: 4 tools. You: live activity and `/supi-processes`. |
| Context cost | ~550 tokens in every request ([details](#context-cost)) |
| Needs | Pi's Bash tool in a TUI or RPC session |
| Status | Beta |

## Install

Run `pi install npm:@mrclrchtr/supi-processes` and then `/reload`. Add `-l` for a project-only install. No other SuPi package is required. In the installer, select Processes or All, not Recommended.

## Usage

> Start the benchmark in the background. Update the documentation while it runs. When it finishes, check the exit code and show me the last 30 lines if it failed.

The agent can use these tools directly or from Codemode (namespace `process`):

- `process_start` returns a session handle (`processId`), a label or command preview, and a timeout. Acceptance does not mean Bash has permission, has started, or has succeeded.
- `process_result` returns the status and combined output. While active, it shows the last 20 lines by default. After completion, it shows the Bash result within output limits. Ask for the last N lines, a range starting at line 1 or later with an optional inclusive end, or just the outcome (`lines: { last: 0 }`). Older lines may require permission to use Pi's `read` tool. Check truncation, file references and missing-range warnings.
- `process_list` shows active commands and the ten most recent completions on this branch. Recover a lost handle here, even if a Codemode script failed after launch. Older handles still work.
- `process_stop` requests a stop. You can repeat it safely. A stopping command has not yet finished.

Keep the handle and status with the output. A zero exit means `succeeded`; a nonzero exit means `failed`. Both include `exit_code`. Timeout (`timed_out`), cancellation (`canceled`) and execution errors (`error`, including permission denial) are separate outcomes. You can collect the result again.

In the terminal, open `/supi-processes`, select with ↑/↓ and press Enter to follow the live tail. Press **x**, then **y** to stop only that command. Esc goes back or closes the viewer without stopping work or asking the model.

### Notices and waits

Continue other work or end the turn instead of polling. A completion notice can wake an idle session or arrive at a turn boundary. It does not interrupt a tool. Stopping a command or collecting its terminal result suppresses a pending completion notice. An explicit wait (`wait: true`) waits for termination, not a log match.

For example, ask the agent to notify you when a build prints `Ready`. Each `notifyOn` rule matches a case-sensitive substring or an RE2 pattern on one line. Rules fire once unless set to repeat. After the first hint, Pi groups further matches per process for 15 seconds or until completion. Notices give counts and line references, not log text. Matching is best effort: bursts can skip lines. A hint is not proof of readiness.

## Settings

- `processes.maxConcurrentProcesses`: 8 per session. Set a positive integer globally or in a trusted project, or use **Processes** in the optional `/supi-settings` UI. Starting and stopping commands count. Lower limits affect new starts only. A full session rejects new starts without queuing them.
- `bash-timeout.defaultTimeout`: 600 seconds by default, even without Extras. The agent can specify a different positive timeout in seconds for one command. Foreground Bash is unchanged.

## Context cost

The four tool declarations add a fixed cost. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~550 tokens for `process_start`, `process_result`, `process_list` and `process_stop`. |
| When used | Notices add short summaries; collecting a result also adds the selected log text. |

To reduce the cost, disable unused tools with `/supi-capabilities` in Extras or inspect logs in the viewer.

## Limits and privacy

- Installation does not override session capabilities. Commands use the session's callable Bash, permissions, working directory and shell settings. Pi may queue nested calls under sequential execution. Print and JSON modes reject starts. Agent and Reviewer children do not inherit these tools automatically.
- **Live output precedes Bash's final filters.** The viewer, live snapshots and `notifyOn` can see unfiltered output. To redact live results sent to the model, filter `process_result` itself with its own `tool_result` hook, including structured output and file references. A final Bash filter cannot retract earlier disclosures or match hints. After settlement, results use the filtered Bash response, not an earlier snapshot or an unfiltered path from Bash details.
- Handles survive compaction, not session replacement, reload or shutdown. Leaving the launch branch hides its results and stops its active commands. Returning does not restart them. An explicit parent abort stops owned work and pauses automatic notices until new user input.
- This is not a daemon manager. Stop, timeout and teardown inherit Pi Bash cleanup limits: descendants that move to a separate process group may survive ([Pi #10797](https://github.com/earendil-works/pi/issues/10797)).
