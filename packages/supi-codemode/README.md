<div align="center">
  <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-codemode/assets/social-preview.png" alt="SuPi Codemode" width="100%">
</div>

# @mrclrchtr/supi-codemode — Compact rows and parallel Bash for Pi

See nested calls, failures, and timings without expanding a Codemode script. Your agent can run independent Bash commands together in Pi Codemode and check each exit code, even when a command prints nothing. Short previews link to the full output so the agent need not run a command again to read more.

| | |
|---|---|
| For | You and your agent: compact rows and the `bash_batch` tool. |
| Context cost | ~20 tokens per request while Codemode is active ([details](#context-cost)) |
| Needs | Pi's Codemode. Only `bash_batch` needs Bash. |
| Status | Beta |

## Install

Run `pi install npm:@mrclrchtr/supi-codemode` and then `/reload`. Add `-l` to the install command for a project-only install.

## Usage

### Compact Codemode rows

![Compact codemode row with nested calls](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-extras-codemode.png)

Collapsed Codemode rows show what a script did without displaying its source.

- Start the script with a comment to describe its purpose in the header. The status, duration, call count and model cost appear on the right as space permits.
- Each nested call has one line with its key argument (for example a path, command, or code-intelligence query), its status, and its duration from 100 ms. A failed call shows its error.
- Consecutive identical calls merge into one line with a count (`×5`) and their total duration.
- A warning means the script completed but a nested call or Bash command failed or was cancelled. A red cross in the header means the script itself failed. The first output line or script error closes the row.
- At most 8 call lines show. Running and failed calls take priority, then the latest other calls. When calls are hidden, one line summarizes them, for example `… 5 more calls: bash ×4, read ×1`.

Expand tool output (`Ctrl+O` by default) to see Pi's full view with the script and its output. This also works for tools that wrap `codemode` and keep its `code` input.

### Parallel Bash

Ask the agent to check the working tree and summarize the diff in parallel. In Codemode, `api("batch")` lists the helper and `api("bash_batch")` shows its signature.

```js
return await tools.bash_batch({
  commands: ["git status --short", "git diff --stat"],
});
```

When a batch finishes, the compact view shows individual command outcomes, prioritizing failures when space is limited. Consecutive identical batches merge only when their outcomes match. SuPi keeps commands, labels and statuses for the last 256 batches in session memory, but not command output. This lets the compact view show labels or commands even when Pi clips the batch preview. For clipped previews, the view shows `commands unavailable` while the batch runs and after reload, session restore or eviction. A successful batch call does not guarantee every command succeeded.

Use labels and timeouts in seconds to distinguish longer checks. Commands run concurrently, so keep dependent operations and writes to the same files separate.

```js
const batch = await tools.bash_batch({
  commands: [
    { command: "git diff --check", label: "whitespace", timeout: 15 },
    { command: "git status --short", label: "status", timeout: 10 },
  ],
});
return batch.results.filter(r => r.status !== "executed" || r.exit_code !== 0);
```

Use `output: "full"` to filter longer results inside the script. For example, return only the last paragraph of an issue and its comment count:

```js
const { results } = await tools.bash_batch({
  output: "full",
  commands: [
    "gh issue view 956 --json body --jq .body",
    "gh api repos/{owner}/{repo}/issues/956 --jq .comments"
  ]
});
if (results.some(r => r.status !== "executed" || r.exit_code !== 0 ||
    r.clipped || r.truncated || r.full_output_error)) {
  return results.map(({ output, ...status }) => status);
}
return { last: results[0].output?.trim().split(/\r?\n\r?\n/).at(-1), count: Number(results[1].output) };
```

Results follow input order and distinguish exit codes from refused calls and execution failures such as timeouts or interruptions. The caller decides which exits are expected.

Pi validates the whole batch before running any commands. An empty list or a timeout of `"bad"` rejects the entire request, and the validation error can include the submitted commands. A numeric timeout of `0` passes that check but Bash rejects just that command; the others still run.

## Settings

Turn off **Codemode View → Compact rows** (`codemode-view.compact`, default `true`) to keep Pi's native view. Changes apply to new rows. Run `/reload` to rebuild existing rows.

## Context cost

The namespace introduces the tool to Codemode. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~20 tokens while Codemode is active, plus the shared namespace heading if this is the first namespace. |
| When used | Returning the batch adds up to 500 UTF-16 code units per successful command or 2,000 per nonzero exit by default, or up to 131,072 across a full batch, plus status and file metadata. |

To reduce the cost, filter results in the script before returning them.

## Limits and privacy

Each command uses the session's Bash tool and permission hooks. Ambient Agent Runs can discover the extension; isolated Agent Runs and Review sessions do not load it. No command is retried.

Full mode accepts up to 8 commands and checks all lengths before starting any command. Each command can use up to 16,384 UTF-16 code units and each label up to 256. The 131,072-unit output budget is split equally, so a long result can be clipped even if another command prints nothing. Pi can also truncate output before the batch receives it. Check both `clipped` and `truncated` before using the text as complete.

When a preview is clipped, read `full_output_path` for the complete text. The helper reuses Bash's saved file or writes a private temporary file, which may contain sensitive output and stays until the OS removes it. Check `full_output_error` if saving failed or if a recovery path or error exceeds 4,096 UTF-16 code units in full mode.

On cancellation the helper signals running commands and preserves completed results where possible. If Pi stops the entire script, the caller may not receive those results. An interrupted command may have stopped before or after starting. Check side effects before retrying.
