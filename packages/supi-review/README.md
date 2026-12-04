<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-review">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-review/assets/social-preview.png" alt="SuPi Review" width="100%">
  </a>
</div>

# @mrclrchtr/supi-review — Independent Code Reviews for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-review)](https://www.npmjs.com/package/@mrclrchtr/supi-review)

The [Pi coding agent](https://github.com/earendil-works/pi) gets up to four independent reviewers that inspect one frozen copy of your Git changes against criteria you name, such as your coding standards or an issue. Each reviewer returns its own findings and verdict, while you and the agent continue to work.

| | |
|---|---|
| For | The agent: 4 tools. You: the `/supi-review` command, a footer indicator, and a **Review** page in `/supi-settings`. |
| Context cost | ~1,250 tokens in every request, ~200 of them shared with `supi-agent`. Each review also runs 1 to 4 reviewer sessions with the session model ([details](#context-cost)) |
| Needs | Git and a repository with at least one commit |
| Status | Beta, opt-in: not in the Recommended release stack. Interfaces can change. |

![/supi-review picking a commit, drafting tasks with the Planner, and showing verdicts](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-review.gif)

## Install

```bash
pi install npm:@mrclrchtr/supi-review
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## Usage

### Ask the agent

Ask for a review in normal words, and name the criteria:

- "Review my uncommitted changes against the repository standards."
- "Review this branch against issue #287: one task for the spec, one for the standards."
- "Audit `packages/api` for unchecked error paths."

The agent calls `review_run` with a Git target and one to four review tasks. Each task gets its own reviewer session. All tasks of one review inspect the same frozen copy, so later edits in your checkout do not change what they see.

**Targets.** A review inspects one of these:

- the current files, including staged, unstaged, and untracked files that Git does not ignore
- committed state, from one commit to another commit (`HEAD` when not given)

**Review modes.** Each task has one mode:

- `change` reviews what changed between the two states. It reports problems that the change causes, and problems in changed code that already existed.
- `state` reviews the files as they are after the change, for example for an audit. It can report any problem that matches its criteria.

For branch work, the start point must be the merge base (`git merge-base main HEAD`), not the tip of the base branch. If the agent uses the tip, commits that landed on the base branch later show as reversed changes. The review then still runs and warns about the divergence.

The agent can also give a list of paths to focus on. The paths focus every reviewer; they do not limit what a reviewer may inspect or report.

### Review with `/supi-review`

Run `/supi-review` in the interactive TUI to start a review yourself:

1. Select the target: **Current work**, **Current work against a base branch**, **Committed work against a base branch**, or **One commit**.
2. Select the reviewer model.
3. Review the whole repository, or enter paths to focus on, one per line.
4. Write the tasks yourself, or select **AI suggests tasks** to let the Planner suggest them from your recent conversation. Edit the tasks and select a mode for each.
5. Confirm. The command waits for the result and shows it in the conversation.

If the selected target changes before the reviewers start, the command stops.

### Background reviews

In the interactive TUI and in RPC mode, an agent-started review runs in the background by default. The agent gets a handle and continues; one notice arrives when all tasks are done, and the agent then gets the report with `agent_result`. You stop a review with `agent_cancel`, or stop a single reviewer in `/agents`. A background review stops when you reload, resume, switch the session, or leave the session branch where it started; it does not survive a restart.

In print and JSON mode, reviews run in the foreground. `/supi-review` always runs in the foreground.

### Results

Each task gets its own verdict. The package does not combine them into one judgment:

- **issues**: at least one finding blocks acceptance
- **incomplete**: the reviewer could not cover all criteria
- **pass with findings**: only non-blocking findings
- **pass**: no findings

A long report goes to the conversation in pages; the agent reads the next page with `review_output`. Stored reports expire after 30 minutes, and when you reload, resume, or change the session branch.

When a review has findings, the agent asks you what to verify or fix. Change this with **After review** (see [Settings](#settings)). A direct instruction from you always has priority.

### See progress

- **Footer.** One entry shows the running reviews (`⠋ review 1/3`), a finished background review that the agent did not collect yet (`review ready`), or the verdict counts of the latest review (`review ✗1 ?1 ⚠1 ✓2`: issues, incomplete, pass with findings, pass). Without the SuPi footer, Pi's status line shows the same text.
- **`/agents`.** Shows each reviewer session with its status and transcript. You can stop one reviewer there; the other tasks continue. This viewer is shared with `supi-agent`.

### What reviewers can do

Reviewers have `read`, `bash`, `grep`, `find`, `ls`, and the Code Intelligence inspection tools. They get your repository's root `CLAUDE.md` or `AGENTS.md` in full, and they read the instruction files of the directories that they review. They are told not to run tests, builds, or services, and not to change files or Git history.

To give reviewers more facts, name the source in the task, for example an issue, spec, or ADR, and quote the rules that apply. When you already know test results, put them in the shared context with the commit that they apply to. Reviewers treat them as your claims, not as verified results.

## Settings

Open `/supi-settings` and select **Review**. The settings are in the `review` section of `~/.pi/agent/supi/config.json` (all projects) or `.pi/supi/config.json` (one project). Most project values apply only in a trusted project; see [Privacy and security](#privacy-and-security).

| Label | Key | Default | Effect |
|---|---|---|---|
| Agent tools | `agentToolEnabled` | on | Gives the agent `review_run`, and `agent_result` and `agent_cancel` to collect and stop background reviews. When off, `agent_result` and `agent_cancel` stay only if another package, such as `supi-agent`, needs them. `review_output` and the commands stay. |
| Reviewer model | `agentModel` | current session model | Model for all reviewers of an agent-started review. `/supi-review` asks for the model each time. |
| Reviewer thinking level | `reviewerThinkingLevel` | `max` | Reasoning level of reviewers, limited to what the model supports |
| Planner model | `plannerModel` | current session model | Model for the Planner in `/supi-review` |
| Planner thinking level | `plannerThinkingLevel` | `low` | Reasoning level of the Planner |
| Recovery model | `recoveryModel` | disabled | Optional second model that gets one more turn when a reviewer ends without a result. The reviewer model always gets the first retry. |
| Reviewer codemode | `reviewerCodemodeEnabled` | off | Lets reviewers use Pi codemode scripts and the classifier and image models of the session |
| Reviewer web access | `reviewerWebEnabled` | off | Gives reviewers the web tools that your session has from [`supi-web`](../supi-web/README.md). Web content can explain criteria, but every finding must rest on code. |
| Bootstrap command | `bootstrapCommand` | empty | Shell command that runs once in the review copy before reviewers start, for example `pnpm install --frozen-lockfile`. When empty, a reviewer can install dependencies when needed. |
| After review | `postReviewPolicy` | `ask` | What the agent does when a review has findings: `ask`, `verify` (then ask), `verify-and-fix`, `fix`, or `report` |
| Local reviewer replay | `auditEnabled` | off | Saves every reviewer conversation for seven days and gives the agent `review_audit` to read them (needs **Agent tools**) |
| Footer indicator | `footerIndicator` | on | Shows the review entry in the footer |

Changes apply at once. The thinking levels accept `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`; an invalid value stops the review with an error.

## Context cost

The tool declarations are in every request. Each review also runs reviewer sessions with their own context. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~1,250 tokens for `review_run`, `review_output`, `agent_result`, and `agent_cancel`. `review_run` is ~850 of them. `agent_result` and `agent_cancel` (~200) count once when you also install `supi-agent`. |
| Opt-in | ~350 tokens for `review_audit`, after you turn on **Local reviewer replay** |
| When used | One review result or report page adds at most 12,000 characters (~3,000 tokens); the agent reads more pages with `review_output`. Starting a background review adds a short handle, and its completion notice adds a few lines. |
| Outside your conversation | Each task runs one reviewer session with the **Reviewer model** at thinking level `max` by default. A reviewer makes many requests while it inspects code, so one review can cost much more than the conversation turn that started it. The optional Planner makes one request with up to 8,000 characters of your recent conversation. A reviewer that ends without a result can get one or two more turns. |

To reduce the cost, turn off **Agent tools** in `/supi-settings` and use `/supi-review` yourself, select a smaller **Reviewer model** or a lower **Reviewer thinking level**, or use fewer tasks per review.

## Requirements and limits

- The directory must be a Git repository with a `HEAD` commit. A committed `change` review cannot end at the root commit; a `state` review can.
- A review has 1 to 4 tasks. Task instructions and the shared context can each have up to 16,000 characters.
- Each review creates a temporary Git worktree and removes it when the review ends. The worktree uses disk space for one checkout of the repository.
- A root `CLAUDE.md` or `AGENTS.md` larger than 100,000 bytes stops the review before it starts. Other instruction file names come from the Code Intelligence setting `instructionFileNames`; a project value of this setting applies only in trusted projects.
- There is no limit on concurrent reviews. Each has its own worktree and up to four reviewer sessions.

## Privacy and security

- Reviewers send repository content to the reviewer model's provider, like the main agent does.
- The review rules forbid changes, but the review copy is not a sandbox: reviewers have `bash` in it.
- In a project that you have not trusted, its `.pi/supi/config.json` cannot set the bootstrap command, reviewer codemode, reviewer web access, models, thinking levels, or **After review**; your global values apply instead, and Pi warns you once per session. Only **Agent tools**, **Local reviewer replay**, and **Footer indicator** apply from any project. Pi asks about trust only when a project has resources such as `.pi/settings.json`; for a project without them, run `/trust` in interactive Pi to apply its review settings. A one-time `--approve` does not apply them.
- With **Reviewer codemode**, auxiliary model calls can send repository content to other providers and cost money. With **Reviewer web access**, search queries and URLs go to external services.
- **Local reviewer replay** saves reviewer messages, tool calls, and tool output under `~/.pi/agent/supi-review/audits/`, readable only by your user. Each replay is deleted after seven days.

## Troubleshooting

- **Old review worktrees stay after a crash.** After the Pi session that started the review has ended, run `/supi-agent-cleanup`. It removes SuPi review and agent worktrees whose owner process has exited and leaves those of running sessions alone. It replaces `/supi-review-cleanup`.
- **Reviewers search for missing dependencies.** Set **Bootstrap command** to your install command.
- **A branch review shows unrelated reversed changes.** The start point is the tip of the base branch; use the merge base.
- **The agent cannot see a report.** Stored reports expire after 30 minutes, reload, resume, or a branch change. Run the review again.
