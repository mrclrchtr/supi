<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-context">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-context/assets/social-preview.png" alt="SuPi Context" width="100%">
  </a>
</div>

# @mrclrchtr/supi-context — Context Window and Token Usage Report for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-context)](https://www.npmjs.com/package/@mrclrchtr/supi-context)

Shows what fills the context window of your [Pi](https://github.com/earendil-works/pi) session: `/supi-context` attributes tokens to tools, prompt sections, skills, and files, and shows how much room is left before compaction.

| | |
|---|---|
| For | You: the `/supi-context` command. The agent: the opt-in `context_report` tool. |
| Context cost | None by default; ~200 tokens in every request when you turn on the agent tool ([details](#context-cost)) |
| Needs | Nothing. Optional: [`supi-settings`](../supi-settings/README.md) to turn on the agent tool from `/supi-settings`. |
| Status | Recommended release stack |

![Context Usage Report](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-context.png)

## Install

```bash
pi install npm:@mrclrchtr/supi-context
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## Usage

### See where your context goes

In the interactive terminal UI, run:

- `/supi-context` — show the report with short previews of long lists
- `/supi-context full` — show the same report with complete lists

The report shows:

- the model, its context window, the used tokens, and the usage and pressure percentages
- **Headroom**: the tokens that are left before auto-compaction starts, or before the context window is full when auto-compaction is off
- the **Compaction reserve** and whether this branch was compacted
- a usage bar and a breakdown by category: system prompt, tool declarations, user and assistant messages, tool calls, tool results, other messages, and an unattributed remainder
- each system-prompt section with its parts: rules and tool snippets per tool, skills per skill, and project context per file
- each tool declaration with its tokens and the package that owns it
- instruction files (`AGENTS.md`, `CLAUDE.md`), other context files, and injected files
- sections that other SuPi packages add, such as **Debug** from [`supi-debug`](../supi-debug/README.md)

The **from** column tells you where an item comes from: the package that owns it, `pi` for Pi itself, `auto-discovered` for a skills or extensions directory, `local:<path>` for a package installed from a path, or `npm:`/`git:` for an installed package. The report has a legend.

Use the report to find the tools, skills, and files that cost the most. Then turn off what you do not need (see [Context cost](#context-cost)).

The report stays in your session transcript, but it is not sent to the model.

### Let the agent check its context

When you turn on **Agent Tool** (see [Settings](#settings)), the agent can call `context_report`:

- Without arguments, it returns a small capacity reading: used tokens, usage and pressure percentages, headroom, the compaction reserve, and whether the session was compacted. The agent can use it to decide whether a large operation still fits.
- With `mode: "full"`, it also returns the token breakdown of the report above, and for each active tool the setting and scope that turned it on.

Example requests:

- "Check how much context is left before you read these logs."
- "Which tools and skills use the most of the prompt? Which setting turned on each tool?"

## Settings

Open `/supi-settings` → **Context**.

| Setting | Config key | Default | Effect |
|---|---|---|---|
| **Agent Tool** | `context.agentToolEnabled` | `false` | Gives the agent the `context_report` tool. The change applies to the running session without `/reload`. |

Without `supi-settings`, set the key in your SuPi config:

```json
{
  "context": {
    "agentToolEnabled": true
  }
}
```

The `/supi-context` command needs no configuration.

## Context cost

By default, this package adds nothing to the requests that the model gets. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | None |
| Opt-in | ~200 tokens for `context_report`, after you turn on **Agent Tool** |
| When used | `/supi-context` adds nothing to the conversation. A `context_report` call adds ~60 tokens; a full report adds a few thousand tokens, more with many tools, skills, and files. A full report that is larger than Pi's tool output limit goes to a temporary file, and the call adds only the capacity reading and the file path. |

The report helps you lower the cost of other packages: turn off setting-gated tools in `/supi-settings`, hide tools or skills for one session with `/supi-capabilities` from [`supi-extras`](../supi-extras/README.md), or keep skills out of the prompt with [`supi-skills`](../supi-skills/README.md).

## Limits

- `/supi-context` is available only in the interactive terminal UI, not in print or RPC mode. `context_report` works in all modes.
- Token counts are estimates. Pi counts characters ÷ 4; the report multiplies each estimate by a calibration factor, which it calculates from the measured input of the latest request. Before the first response and directly after a compaction, Pi has no measurement: the report then shows uncalibrated estimates and a note.
- The **unattributed** remainder is the measured total minus all estimates: provider overhead and the remaining estimation error. It is negative when the estimates are larger than the measurement.
- Pressure and headroom use the auto-compaction threshold while auto-compaction is on, and the full context window when it is off.
- The **Compaction reserve** lowers the auto-compaction threshold. It is not the output budget of the summary.
- Before the first prompt after a start or `/reload`, the system prompt appears as one `(not yet sent)` section, and the tool declarations are estimated from the active tools.
- The temporary file of a large full report can be removed at any time.

## Troubleshooting

- **`/supi-context` is an unknown command.** Pi runs in print or RPC mode. Start Pi in the interactive terminal UI.
- **The agent has no `context_report` tool.** Turn on **Agent Tool** in `/supi-settings` → **Context**, and check that the tool is not hidden with `/supi-capabilities` or Pi's `/tools`.
- **The numbers show an approximation note.** Pi has no measured usage yet. Send a prompt, then run `/supi-context` again.
