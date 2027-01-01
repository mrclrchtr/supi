<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-agent">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-agent/assets/social-preview.png" alt="SuPi Agent" width="100%">
  </a>
</div>

# @mrclrchtr/supi-agent — Delegated Agent Runs for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-agent)](https://www.npmjs.com/package/@mrclrchtr/supi-agent)

Lets the [Pi coding agent](https://github.com/earendil-works/pi) hand a task to a child agent with its own context, in the background or in parallel, and get back only the child's report. With `/supi-plan-critique`, an independent agent checks a plan, asks you about its decisions, and sends its critique back before you approve the plan.

| | |
|---|---|
| For | You and your agent: the agent uses `agent_run`, `agent_list`, `agent_result`, and `agent_cancel`. You use `/agents`, `/supi-plan-critique`, `/supi-agent-cleanup`, and an **Agent** page in `/supi-settings`. |
| Context cost | ~1,350 tokens in every request (~200 shared with `supi-review`); each Agent Run uses its own context and model requests ([details](#context-cost)) |
| Needs | Nothing. Optional: `@mrclrchtr/supi-web` for Web tools in Agent Runs, a Git repository for parallel writers in worktrees. |
| Status | Beta, not in the Recommended release stack |

![The model delegating a search to an explore Agent Run and using its result](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-agent.gif)

## Install

```bash
pi install npm:@mrclrchtr/supi-agent
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

This package is beta software. Its interfaces can change between major releases.

## Usage

### Delegate a task

The agent starts an **Agent Run** with `agent_run` when a task is independent of the conversation, for example a search through a large repository or an implementation in another worktree. The child agent starts with a fresh context: it does not see your conversation, only the instructions the agent writes for it. Only its final report comes back to the parent.

Each run uses an **Agent Profile**. Three profiles are built in:

| Profile | Use for | Tools | Changes files |
|---|---|---|---|
| `explore` | Local repository lookups, not external research | `read`, `grep`, `find`, `ls`, a read-only [`git`](#git-queries) tool, the Code Intelligence tools, `codemode`, and [Web tools](#web-tools) when available | No |
| `general` | Implementation, investigation with a shell, and external research | `read`, `grep`, `find`, `ls`, `bash`, `edit`, `write`, the Code Intelligence tools, `codemode`, and Web tools when available | Yes |
| `full` | Tasks that need the tools, extensions, or skills of your session; off by default | Everything your session loads for the working directory; see [Session tools](#session-tools) | Yes |

They run on the session's model and thinking level unless you set another one in [Settings](#settings). You can add your own profiles; see [Custom profiles](#custom-profiles).

Example requests:

- "Use an explore agent to find where the retry limit is read, and continue with the tests meanwhile."
- "Start three explore agents in parallel: one each for the API, the database layer, and the CLI."
- "Ask the explore agent from before which tests depend on that setting."

One `agent_run` call can start as many tasks as there are free Agent Run slots in the session. The transcript row of each run shows its model, thinking level, turns, tool uses, and Usage.

### Background runs

In the interactive terminal and in RPC mode, read-only runs, such as `explore`, run in the background by default. The agent gets a batch handle and continues with other work:

- When a task finishes, a short completion notice reaches the agent at the next safe point, or starts a turn when the agent is idle. The notice contains the task identifier and status, not the report.
- The agent collects the reports with `agent_result`, or waits for all of them. It can stop a batch with `agent_cancel`.
- Pi counts each task's model usage when it finishes, even before collection. `/agents` marks any remaining usage that needs collection, such as summary costs.

Runs that change files in your working directory run in the foreground, one at a time; see [Parallel writers](#parallel-writers-in-linked-worktrees). Print and JSON mode run every batch in the foreground.

By default, four Agent Runs can be active in one session, foreground and background together. A batch that does not fit is rejected as a whole; there is no queue. Change the limit with **Active Agent Run limit**. Reviews of `supi-review` have their own limit.

When you abort the agent (Escape while it works), active background batches stop. When the agent finishes its turn normally, they continue. If you move to another branch of the conversation in `/tree`, the active tasks of batches started on the left branch stop. `/reload`, a new session, and closing Pi stop all runs.

### Continue a conversation

Every run saves its child conversation. The agent can send a follow-up to the same child with a new task, so the child keeps its earlier findings and does not start again. `agent_list` lists the saved conversations on the current branch.

- A follow-up uses the current settings of its profile. It does not repeat earlier tool calls, and it tells the child to check current files again.
- The agent must collect a background result before it can continue that conversation.
- Saved conversations follow Pi's branches, forks, and clones. They are stored in your session file, which becomes larger.
- A conversation that is not on the current branch, or whose saved data is damaged, cannot be continued. SuPi does not start a new conversation in its place.

### Parallel writers in linked worktrees

A profile that can change files, such as `general`, needs exclusive access to the worktree it works in. Where it works decides how it can run:

| Writer's working directory | Runs |
|---|---|
| The current worktree or the main worktree | Only as the single task of a foreground batch |
| Another linked Git worktree of the same repository | In parallel with other writers and read-only tasks, and in the background by default |
| The current worktree, shared on request (`new.sharedWorktree`) | In parallel with you, other shared writers, and any other task, and in the background by default |

Example requests:

- "Implement #643 and #644 in parallel with general agents, each in its own new worktree."
- "Let a general agent implement the fix in `/repo/.worktrees/ticket-643`."

A shared writer suits tasks that need your checkout, such as a running dev server or uncommitted files. Nothing coordinates its edits, so they can collide with yours and with other agents'. Follow-ups of its conversation stay in the shared worktree; its result and its `agent_list` row say "shared worktree". Example request:

- "Let two general agents check the running app in this worktree in parallel."

The agent can name an existing worktree, or let `agent_run` create one:

- A created worktree is a sibling of the main worktree, for example `/repo.supi-ticket-643-1a2b3c`, on a new branch that starts at the current `HEAD` or at a given commit. Uncommitted changes are not copied; the result says so when there are any.
- Set **Worktree bootstrap command**, for example `pnpm install`, to prepare each created worktree before its task starts.
- If the batch is rejected before a task starts, SuPi removes the worktrees and branches it created. After a task has started, they are kept, whatever the result. The result names the directory, the branch, and the base commit. Remove them yourself after merging, with `git worktree remove` and `git branch -d`.

While a writer runs, SuPi locks its worktree with `git worktree lock`, so `git worktree list` shows the owner. A batch is rejected before it starts when two writers use one worktree, or when the worktree is locked by another tool or another Pi session. If a crashed Pi session left a SuPi lock, run `/supi-agent-cleanup` after that session has ended. It unlocks such worktrees and never deletes a worktree that `agent_run` created for you.

Plain `git worktree` worktrees, [Worktrunk](https://worktrunk.dev) worktrees, and colocated jj workspaces work without configuration. GitButler lanes and non-colocated jj workspaces are not linked Git worktrees; writers there follow the single-task foreground rule.

> [!IMPORTANT]
> A worktree lock coordinates SuPi writers. It is not a sandbox: `bash` can still leave its worktree. Worktrees of one repository also share branches and tags, the stash, Git config and hooks, ports, temporary directories, and package stores. Give parallel tasks separate branches and ports, and do not use the stash.

### Plan Critique

Run `/supi-plan-critique` after the agent proposes a plan and before you approve it. An independent **Plan Critic** checks the plan, asks you about the decisions in it, and hands its critique back to the agent that wrote the plan.

```mermaid
flowchart TD
    A["/supi-plan-critique"] --> B["Take the last agent answer verbatim"]
    B --> C["Plan Critic checks the plan against the code and its sources"]
    C --> D["Plan Critic asks you through the ask_user form"]
    D --> C
    C --> E["Closing message, sent inside a fixed frame as your message"]
    E --> F["The agent presents the plan, revised where needed, and implements nothing"]
    D -- "Form dismissed" --> X["Run ends, nothing is sent"]
    C -- "Failure or Escape" --> X
```

1. The command takes the text of the last agent answer on the current branch. If that answer opened an `ask_user` form, cancel the form first; its questions go along as open questions of the plan. The conversation before the answer goes along as background: your messages, the agent's text, and its `ask_user` forms with your answers, but no thinking, other tool calls, or tool output.
2. The Plan Critic starts with a fresh context in your working directory and checks the plan. It can ask you through the `ask_user` form at any time. A question you leave unanswered stays undecided.
3. Its closing message reaches the agent as your next message, inside a fixed frame: your decisions are binding, other open questions must be raised again, each point must be verified before it is adopted, and nothing is implemented. The agent presents the complete plan, revised where needed, and stops.
4. The next `/supi-plan-critique` continues the same Plan Critic: it keeps its earlier check and your answers and gets the revised plan. Run `/supi-plan-critique fresh` to start a new Plan Critic, for example for a different plan.

While the Plan Critic works, its live transcript replaces the editor. Press Escape to cancel, or Ctrl+O to open the run in [`/agents`](#inspect-runs-with-agents). On a failure, a cancellation, a dismissed form, or an empty closing message, nothing is sent. If the agent became busy meanwhile, the critique goes into the editor instead.

The command runs only in the interactive terminal, only while the agent is idle, and only when the last agent answer is complete and has text. It does not check whether that answer is a plan.

The Plan Critic gets `read`, `grep`, `find`, `ls`, `bash`, the Code Intelligence tools, `ask_user`, `codemode` when **Codemode** is on, and the Web tools of your session. It loads no `AGENTS.md` or `CLAUDE.md` files, no other extensions, and only the skills you name in its settings. `agent_run` cannot start it.

> [!WARNING]
> The Plan Critic works in your real working directory and has an unrestricted `bash` tool. Only its instructions keep it from changing files; this is not an access control.

The Plan Critique form comes from the bundled `@mrclrchtr/supi-ask-user`. This package does not give the agent itself an `ask_user` tool; install `@mrclrchtr/supi-ask-user` for that.

### Inspect runs with `/agents`

`/agents` opens a viewer for the Agent and Reviewer runs of the current session, in the interactive terminal only. It also lists the effective Agent Profiles and profile errors. For each run it shows status, model, thinking level, turns, tool uses, Usage, the conversation, and in **Details** the system prompts and full tool data.

| Key | Action |
|---|---|
| Type text | Search the run list |
| `↑` `↓`, `Enter` | Select and open a run, profile, or error |
| `Tab` / `Shift+Tab` | In the list, switch between Agent and Reviewer runs; in a run, switch between Conversation and Details |
| `Alt+←` / `Alt+→` | Go to the previous or next run |
| `Page Up` / `Page Down`, `Home` / `End` | Scroll; `Page Up` pauses following new output, `End` resumes it |
| `s` | Send a steering message to the selected run |
| `x` | Stop the selected run, after confirmation |
| `Esc` | Go back to the list, then close the viewer |

Pi's thinking and tool-detail shortcuts (Ctrl+T and Ctrl+O by default) also work in the viewer. Closing the viewer does not stop runs. Transcripts are kept in temporary files until the session ends.

### Custom profiles

SuPi reads profiles from three places. For each field, the first source that sets it wins:

1. `.pi/supi/agents/<id>/profile.json` in the project, only in a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`
2. `<agent-dir>/supi/agents/<id>/profile.json` ([global config file](../../README.md#global-config-file))
3. the built-in profiles of this package

So a small file can change one field of a built-in profile. For example, `<agent-dir>/supi/agents/general/profile.json` with this content keeps your global instruction file out of `general` runs:

```json
{ "instructionScopes": ["project"] }
```

A new profile needs a new directory, named with its ID in lowercase kebab-case, with a complete `profile.json`:

| Field | Value |
|---|---|
| `description` | Required. Tells the agent when to select the profile; at most 200 characters |
| `tools` | Required. The tools of the run, from the fixed set in the profile table above, or `"ambient"` for the [session tools](#session-tools). The list replaces the list of a lower source as a whole |
| `systemPrompt` | Required. `"native"` for Pi's own prompt, `"custom"` for a `SYSTEM.md` file next to `profile.json`, or `"supi:explore"` / `"supi:general"` / `"supi:full"` |
| `instructionScopes` | Required. Which `AGENTS.md` or `CLAUDE.md` files runs load: `[]`, `["project"]`, `["global"]`, or `["global", "project"]` |
| `model`, `thinking` | Optional. `provider/model-id` and a Pi thinking level; the default is the session's |
| `timeoutMinutes` | Optional. 1 to 240 |
| `enabled` | Optional. `false` hides the profile from the agent; the default is `true` |

Run `/reload` after you edit a file. A file with an error is ignored as a whole, and Pi shows a warning; a lower source can still supply the profile. The agent can select at most 32 enabled profiles. With no usable profile, `agent_run` is not available.

The built-in prompts are written for a delegated run: only the final message reaches the parent, and nobody can answer questions during the run. Global instruction files are often written for a conversation with a person, for example with a reply language; a run that loads them applies those rules to its report too.

A profile that contains `bash`, `edit`, or `write`, or uses `"ambient"`, counts as a writer. Profiles are isolated from your conversation, not from your files: they have no filesystem or permission sandbox.

#### Session tools

A profile with `"tools": "ambient"`, such as the built-in `full`, gets what Pi loads for the run's working directory, as in a new session there: your global and (in a trusted project) project extensions with their tools and hooks, Pi's codemode, tool search, and MCP, your skills, and the initial tool selection of your `defaultTools` setting. The run reads your Pi settings but never writes them. Before its first prompt, the run waits up to 15 seconds for extensions that check their tools at startup, such as `consulting_run`. It does not get `ask_user` or the agent tools (`agent_run`, `agent_result`, `agent_cancel`, `agent_list`), prompt templates, themes, or `APPEND_SYSTEM.md`.

SuPi extensions that serve only you skip themselves in the run: agent tools and `/agents`, `ask_user`, Debug, Extras, Insights, Prompt Improver, Prompt Suggestions, and Settings.

Turn `full` on in [Settings](#settings) with **Enabled**, then `/reload`. The other extensions run as new instances without a UI, so their hooks and side effects also happen in the run. Pi shares their modules with your session, so an extension that keeps state at module level can change your session when a run starts or ends.

#### Git queries

The `git` tool runs one Git query without a shell. It accepts only `diff`, `log`, `show`, `blame`, `status`, `rev-parse`, and `ls-files`, rejects options that write files or run external diff programs, and counts as read-only. Repository configuration such as aliases and hooks is trusted like your own Git.

#### Codemode

With `codemode` in its `tools` list, a run can write scripts that call its other tools, and the classifier and image models that your session has when the batch starts. To turn it off for a profile, give it a `tools` list without `codemode`.

#### Web tools

A profile can allow `web_fetch_md`, `web_search`, `web_docs_search`, and `web_docs_fetch`; the built-in profiles allow all four. A run gets a Web tool only when `@mrclrchtr/supi-web` is installed and the tool works in your session. Otherwise the tool is absent; the run does not fail. Web tools use your Web settings and count as read-only.

## Settings

Open `/supi-settings` and go to **Agent**. Settings apply globally or per project; Inherit removes the value from that scope. Project values of the run limit, the bootstrap command, and the Plan Critique settings apply only in a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; For **Agent Run tool**, an untrusted project can only turn it off.

| Setting | Key | Default | Effect |
|---|---|---|---|
| Agent Run tool | `agent.agentToolEnabled` | on | Gives the agent `agent_run`. When off, `agent_list`, `agent_result`, `agent_cancel`, and `/agents` stay available |
| Active Agent Run limit | `agent.maxConcurrentRuns` | `4` | Positive integer. Counts foreground and background Agent Runs, not Reviews. Lowering it does not stop active runs |
| Worktree bootstrap command | `agent.bootstrapCommand` | empty | Shell command that runs once in each worktree `agent_run` creates, before its task starts |

These settings apply immediately.

Each profile has its own rows under **Agent**. They write a small `profile.json` in your global or project profile directory, never in the package:

| Setting | Default | Applies |
|---|---|---|
| Enabled | on; `full`: off | After `/reload` |
| Model | the session's model | To the next run |
| Thinking | the session's level | To the next run |
| Instructions | `explore`: project; `general` and `full`: global and project | After `/reload` |

A profile model must be available and authenticated in your session; otherwise the run is rejected before it starts.

### Plan Critique settings

Under **Agent → Plan Critique**. Changes apply to the next Plan Critique.

| Setting | Key | Values | Default |
|---|---|---|---|
| Model | `plan-critique.model` | `current` or `provider/model-id` | `current`, the session's model |
| Thinking level | `plan-critique.thinking` | `current` or a Pi thinking level, clamped to the model | `current`, the session's level |
| Codemode | `plan-critique.codemode` | `true`, `false` | `true` |
| Skills | `plan-critique.skills` | Names of skills that the session has loaded | none |

Choose another model to let a different model check the plan. That model's provider then gets the conversation before the plan, not only the plan. For example, give the Plan Critic your project's testing and design workflows in `.pi/supi/config.json`:

```json
{ "plan-critique": { "skills": ["tdd", "codebase-design"] } }
```

The command stops with an error before the run starts when a value is invalid, the model is unavailable or has no credentials, or a named skill is not loaded or sets `disable-model-invocation`. A Model Invocation override in `supi-skills` does not apply to the Plan Critic.

## Context cost

The agent tools are part of every request; the Agent Runs themselves use their own context. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~1,350 tokens: ~1,150 for `agent_run` and `agent_list`, and ~200 for `agent_result` and `agent_cancel`, which `supi-review` shares |
| When used | Each task adds its final report, at most 16,000 bytes (~4,000 tokens); a longer report is saved to a temporary file that the agent reads from where the shown part ends; a background task also adds a one-line completion notice. A Plan Critique adds the critique as your next message |
| Outside your conversation | Each Agent Run and each Plan Critique is a separate agent session with its own model requests, on the profile's or the session's model. With Debug logging and **Agent Run Retrospectives** on in `supi-debug`, each finished run makes one more request |

To reduce the cost, turn off **Agent Run tool** (this removes `agent_run`), disable profiles you do not use, or hide the tools for one session with `/supi-capabilities` from `supi-extras`.

## Limits, privacy, and security

- **Session tools.** A `full` run loads your extensions and runs their hooks, MCP servers, and language servers again. Shared writers edit your worktree while you work in it.
- **No sandbox.** Profiles control which tools a run gets, not which files it can reach. `bash` runs with your user permissions. Read-only runs see your working directory live, not a snapshot, so your edits can change what they see.
- **Session files.** Saved child conversations are stored in your session file and in exports. The `/agents` transcripts are temporary files that are removed when the session ends.
- **External providers.** Web tools send queries and URLs to external services; Web content is untrusted. With `codemode`, scripts can send repository content to the classifier and image models of your session, which can cost money. Turn off **Codemode** for the Plan Critic, or remove `codemode` from a profile, to prevent this.
- **No restart recovery.** `/reload`, a new session, and closing Pi stop active runs. Saved conversations stay available.
- **Provider errors.** A failed provider request shows as `provider-error` with a short reason, such as `provider status 402 quota error`. Raw responses and credentials are not kept.

## Troubleshooting

- **The agent has no `agent_run` tool.** Check that **Agent Run tool** is on and that at least one profile is enabled and valid; `/agents` lists profile errors.
- **"Agent profile '…' is unavailable" at startup.** The named `profile.json` has an error. Fix it and run `/reload`.
- **A batch is rejected because of capacity.** Retry with the reported number of free slots, wait for active runs to finish, stop them in `/agents`, or raise **Active Agent Run limit**.
- **A batch is rejected because a worktree is locked.** The rejection names the holder. For a lock that a crashed Pi session left, run `/supi-agent-cleanup`. Locks are never taken over silently.
- **A follow-up fails.** Collect the background result with `agent_result` first, and check that you are on the branch where the conversation was saved.

## For extension authors

`@mrclrchtr/supi-agent/api` exposes the profile catalogue and its policy: profile discovery and resolution (`discoverProfileCatalogue`, `resolveProfileDefinition`, `resolveAgentProfile`), the fixed capability set (`AGENT_CAPABILITIES`, `isReadOnlyCapabilitySet`), child session inputs (`createAgentSessionInputs`), and the profile settings sections. The JSDoc in [`src/api.ts`](src/api.ts) and the modules it re-exports is the reference. The Agent Run lifecycle itself belongs to [`@mrclrchtr/supi-agent-runtime`](../supi-agent-runtime/README.md).

More detail: [background delegation design](docs/background-delegation.md), [resumable conversation design](docs/resumable-conversations.md).
