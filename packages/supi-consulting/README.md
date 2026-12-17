<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-consulting">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-consulting/assets/social-preview.png" alt="SuPi Consulting" width="100%">
  </a>
</div>

# @mrclrchtr/supi-consulting — Second Opinions from an External Agent for Pi

The [Pi coding agent](https://github.com/earendil-works/pi) asks Google Antigravity, an independent agent on a different model, for a second opinion or web research. For each Consultation, the agent decides whether Antigravity sees your workspace, and the result shows which sources Antigravity really read.

| | |
|---|---|
| For | The agent: the `consulting_run` tool. You: a **Consulting** page in `/supi-settings`. |
| Context cost | ~550 tokens in every request while Antigravity is available ([details](#context-cost)); each Consultation is a separate Antigravity run |
| Needs | The Antigravity CLI `agy` 1.4.9 or later on `PATH`, signed in once in SuPi's own Antigravity profile |
| Status | Beta, opt-in: not part of the Recommended release stack |

> [!WARNING]
> Antigravity can run commands and change files in every directory that a Consultation exposes. SuPi tells it to change nothing unless the request asks for changes, but it does not enforce this. Read [Security limits](#security-limits) before you install.

## Install

```bash
pi install npm:@mrclrchtr/supi-consulting
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

This package is beta software. Its interfaces can change between major releases.

### Sign in to Antigravity

SuPi never uses your normal Antigravity profile. It keeps its own profile, the Isolated Antigravity Home, and an empty Consultation Workspace in these directories:

```text
<Pi agent dir>/supi/consulting/antigravity/home/
<Pi agent dir>/supi/consulting/antigravity/consultation-workspace/
```

After Pi starts, SuPi checks in the background whether Antigravity is ready; startup does not wait. A spinning icon in the footer shows the check. When it succeeds, the footer shows `✦` before the model name and the agent gets `consulting_run`.

The first time, Pi shows a warning with a sign-in command that contains the resolved paths:

```bash
cd "<consultation-workspace>" &&
HOME="<isolated-home>" AGY_CLI_DISABLE_AUTO_UPDATE=true agy
```

Run the command, sign in, exit Antigravity, and run `/reload`. On macOS, SuPi creates a private keychain inside the Isolated Antigravity Home, so you do not have to enter your keychain password. If a macOS warning shows `antigravity.`, the final `.` is punctuation, not part of the keychain name.

### Switch from supi-antigravity

`supi-consulting` replaces `supi-antigravity`. Remove the old package, then install the new one in the same scope (add `-l` to both for a project install):

```bash
pi remove npm:@mrclrchtr/supi-antigravity
pi install npm:@mrclrchtr/supi-consulting
```

- `antigravity_run` has no alias; the agent uses `consulting_run`.
- The setting is now `consulting.agentToolEnabled`, and it is on by default. SuPi ignores the old `antigravity` section, also a disabled value, and shows a warning at each start or reload while the section exists. Remove it yourself; SuPi does not rewrite your configuration.
- Old conversations do not continue. Start new Consultations.
- Sign in again: the profile directory has moved. SuPi does not read, move, or delete the old `<Pi agent dir>/supi/antigravity/` data.

## Usage

The agent calls `consulting_run` on its own before a non-trivial plan or a hard-to-reverse design decision, after two failed attempts at one problem, before it declares a larger task done, and for research that needs several web sources. You can also ask for it:

- "Ask Antigravity for a second opinion on this migration plan before you start."
- "Let Antigravity research how other projects handle retries for this API, with sources."
- "Ask Antigravity to review the error handling in `src/runner.ts`, with workspace access."
- "Ask the same Antigravity conversation which of the alternatives it would choose."

Antigravity does not see your conversation, only the prompt that the agent writes for it. A Consultation is slow and uses your Antigravity account, so the agent is told to skip it for routine work. A run stops after 5 minutes.

### What the agent selects

For a new Consultation, the agent selects three things. There are no defaults:

- **Agent:** `antigravity`, the only supported Consulting Agent.
- **Model:** one of `gemini-4-hydrogen-low`, `-medium`, `-high`, and `-xhigh` that your account can use. They are one model at rising reasoning levels; higher levels are slower and cost more. The list stays fixed until the next session start or `/reload`.
- **Workspace Access:** with `true`, Antigravity works in your current Pi workspace. With `false`, it works in the empty Consultation Workspace. The agent is told to expose the workspace only when the question needs repository evidence. [Additional directories](#settings) are available with both values.

To continue a conversation, the agent sends a follow-up with the Conversation Handle from the earlier result. The follow-up keeps the original model, working directory, and Workspace Access. A handle stops working when a started follow-up fails or is cancelled. Then the agent starts a new Consultation.

### What the result contains

The result contains Antigravity's answer (at most 16,000 characters) and a summary of what it did: whether it used the web and the workspace, its sources and workspace files, warnings, and the Conversation Handle. The result row also shows the token use of the run.

Sources and files are in two groups:

- **Observed** means SuPi saw Antigravity open the file or fetch the URL, for example with a successful `curl` or `wget` command.
- **Claimed (not observed)** means the answer names it, but SuPi saw no matching activity. A web search result alone is not a page read.

Read claimed sources with care, or let your agent check them.

### Tools that Antigravity gets

Each new Consultation uses a fixed set of Antigravity tools: read files, change and write files, run commands, and search the web. Antigravity has no tool to list directories, search files, or read URLs, so it does these things with commands. Your normal Antigravity agent settings do not apply.

After you update this package, conversations from an earlier version can be incompatible. SuPi then rejects the follow-up before Antigravity starts and asks for a new Consultation.

## Settings

Open `/supi-settings` and go to **Consulting**. Both settings exist in global and project scope.

| Setting | Key | Default | Effect |
|---|---|---|---|
| Consultation tool | `consulting.agentToolEnabled` | on | Turns `consulting_run` and the availability check on or off. Applies at once |
| Additional directories | `consulting.additionalDirectories` | empty | Absolute directories that every Consultation can read and change, also without Workspace Access. Applies to the next Consultation or follow-up |

Enter additional directories as a comma-separated list. SuPi does no shell expansion and no glob matching. For a path that contains a comma, edit the configuration file (`<agent-dir>/supi/config.json` for all projects or `.pi/supi/config.json` for one project; see [global config file](../../README.md#global-config-file)):

```json
{
  "consulting": {
    "additionalDirectories": ["/tmp/octalog-filter-previews"]
  }
}
```

- A project value replaces the global list. An explicit `[]` removes inherited directories.
- Project directories apply only in a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`. Otherwise global directories apply, and Pi warns once per session. For **Agent tool**, an untrusted project can only turn it off.
- Each directory must exist when a Consultation starts, or the Consultation fails before Antigravity starts. Symlinks are resolved, so on macOS `/tmp` and `/private/tmp` are the same entry.
- Prefer a directory for one task over all of `/tmp`, which can contain unrelated sensitive files.
- Files in additional directories are not reported as workspace evidence.
- SuPi ignores the old key `consulting.additionalReadOnlyDirectories`, because it granted only reads, and shows a warning while it exists. Move the directories to `additionalDirectories` and remove the old key.

## Context cost

`consulting_run` is in every request while Antigravity is available; the Consultation itself runs outside your conversation. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~550 tokens for `consulting_run`, only after the availability check finds a signed-in `agy` with a supported model |
| When used | One Consultation adds Antigravity's answer, at most 16,000 characters (~4,000 tokens), plus its lists of sources, files, and warnings |
| Outside your conversation | Each Consultation and follow-up is a separate Antigravity run on the selected Gemini model and your Antigravity account. The availability check makes no paid requests |

To reduce the cost, turn off **Consultation tool**, or hide the tool for one session with `/supi-capabilities` from [`supi-extras`](../supi-extras/README.md).

## Security limits

SuPi writes a permission set to the Isolated Antigravity Home that allows URL reads and commands. Antigravity runs non-interactively: it does not ask you before an action, and an action that needs approval is denied and ends the run with `approval-required`. These are Antigravity rules, not an operating-system sandbox.

- **Commands and file tools can change the selected workspace and every additional directory.** Commands run in Antigravity's terminal sandbox. On macOS, this sandbox blocked command writes outside the selected directories and the temporary directory, but this is Antigravity's mechanism, not a SuPi guarantee.
- Outside the selected directories, Antigravity's approval rules still let file tools create new files, for example in your home directory. Changes to existing files there need approval, so they fail.
- Commands can read files outside the selected directories, such as other repositories, unless the sandbox blocks them, and they have network access. URL reads and commands can reach local and private-network addresses.
- Instructions in fetched pages or workspace files can steer Antigravity into changes or data exfiltration (prompt injection).
- Project-local hooks can run commands and read the Antigravity transcript. With Workspace Access or additional directories, SuPi checks the hook state before Antigravity starts and warns when hooks are active or unknown. Grant directories only when you trust their project customizations.
- Without Workspace Access, Antigravity works in the empty Consultation Workspace, but additional directories stay writable.

Expose your workspace only to Consultations you trust with it, and commit or stash work you want to keep first. The prompt and everything that Antigravity reads go to the Antigravity service.

## Troubleshooting

| Problem | Cause and fix |
|---|---|
| No `consulting_run` and no `✦` in the footer | Read the warning from the availability check. Install `agy` 1.4.9 or later on `PATH`, sign in with the displayed command, or check that **Consultation tool** is on, then run `/reload`. |
| "No supported curated Antigravity model is available to this account" | Your account cannot use a supported `gemini-4-hydrogen` model. |
| Fails with `approval-required` | Antigravity tried an action that needs approval, such as a change to an existing file outside the selected directories. Ask for a result without that action. |
| Fails because the answer is missing, unbound, or does not match the schema | Antigravity did not finish with a valid answer for this request. Start a new Consultation. |
| A follow-up is rejected | The handle stopped working after a failure, a cancellation, or an update of this package, or another follow-up on it is still running. Start a new Consultation. |
| A directory error before the run | An additional directory is missing, not a directory, or not accessible. Fix the setting. |

When a Consultation fails, the result tells the agent the failure reason and how many actions Antigravity's rules denied, by category (`command`, `file-read`, `file-write`, `web-read`, `browser`, `mcp`, `other`). It also lists up to eight file paths that were denied and up to eight file calls with an unknown outcome. A denied action alone does not fail a Consultation that returns a valid answer.

With [`supi-debug`](../supi-debug/README.md) logging on, failures are recorded as `consulting/consultation.failed`, cancellations as `consulting/consultation.cancelled`, and rejected follow-ups as `consulting/consultation.rejected`. Ask the agent to read them with the `debug` tool and the source `consulting`. These events contain no prompts, answers, raw output, or transcripts.

**Denied file paths can contain sensitive names.** The calling agent sees them, and Debug events store them.
