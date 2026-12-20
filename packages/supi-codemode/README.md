<div align="center">
  <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-codemode/assets/social-preview.png" alt="SuPi Codemode" width="100%">
</div>

# @mrclrchtr/supi-codemode — Parallel Bash for Pi

Your agent can run independent Bash commands together in Pi Codemode and check each exit code, even when a command prints nothing. Short previews link to the full output so the agent need not run a command again to read more.

| | |
|---|---|
| For | The agent: one Codemode tool, `bash_batch`. |
| Context cost | ~20 tokens per request while Codemode is active ([details](#context-cost)) |
| Needs | Pi's Codemode and an available Bash tool |
| Status | Beta |

## Install

Run `pi install npm:@mrclrchtr/supi-codemode` and then `/reload`. Add `-l` to the install command for a project-only install.

## Usage

Ask the agent to check the working tree and summarize the diff in parallel. In Codemode, `api("batch")` lists the helper and `api("bash_batch")` shows its signature.

```js
return await tools.bash_batch({
  commands: ["git status --short", "git diff --stat"],
});
```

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

Results follow input order and distinguish exit codes from refused calls and execution failures such as timeouts or interruptions. The caller decides which exits are expected.

Pi validates the whole batch before running any commands. An empty list or a timeout of `"bad"` rejects the entire request, and the validation error can include the submitted commands. A numeric timeout of `0` passes that check but Bash rejects just that command; the others still run.

## Context cost

The namespace introduces the tool to Codemode. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~20 tokens while Codemode is active, plus the shared namespace heading if this is the first namespace. |
| When used | Returning the batch adds up to 500 characters of output per successful command or 2,000 per nonzero exit, plus status and file metadata. |

To reduce the cost, filter results in the script before returning them.

## Limits and privacy

Each command uses the session's Bash tool and permission hooks. Ambient Agent Runs can discover the extension; isolated Agent Runs and Review sessions do not load it. No command is retried.

When a preview is clipped, read `full_output_path` for the complete text. The helper reuses Bash's saved file or writes a private temporary file, which may contain sensitive output and stays until the OS removes it. Check `full_output_error` if saving failed.

On cancellation the helper signals running commands and preserves completed results where possible. If Pi stops the entire script, the caller may not receive those results. An interrupted command may have stopped before or after starting. Check side effects before retrying.
