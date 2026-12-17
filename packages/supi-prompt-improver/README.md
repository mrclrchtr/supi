<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-prompt-improver">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-prompt-improver/assets/social-preview.png" alt="SuPi Prompt Improver" width="100%">
  </a>
</div>

# @mrclrchtr/supi-prompt-improver — Improve Your Prompt Draft Before You Send It in Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-prompt-improver)](https://www.npmjs.com/package/@mrclrchtr/supi-prompt-improver)

Run `/supi-improve` in [Pi](https://github.com/earendil-works/pi) to let a model of your choice rewrite your draft into a clearer request for the agent. It can ask you clarification questions first. You review the proposal, and nothing is sent to the agent until you submit it yourself.

| | |
|---|---|
| For | You: the `/supi-improve` command and the **Prompt improver** page in `/supi-settings`. The agent gets no tools. |
| Context cost | None in every request; one or two requests to your improver model for each `/supi-improve` ([details](#context-cost)) |
| Needs | A model that you select in `/supi-settings` (off by default) from your scoped models (`/scoped-models`). Optional: [`supi-settings`](../supi-settings/README.md) for the model picker. The interactive terminal UI. |
| Status | Not part of the Recommended release stack |

![/supi-improve asking clarifying questions and proposing a sharper request](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-prompt-improver.gif)

## Install

```bash
pi install npm:@mrclrchtr/supi-prompt-improver
pi install npm:@mrclrchtr/supi-settings
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the packages for the current project only.

`supi-settings` gives you the model picker. This package does not bundle it, because another installed copy can already register `/supi-settings`. The package bundles the Ask User form that it uses for clarification questions, but not the `ask_user` tool. To give the agent that tool, install [`supi-ask-user`](../supi-ask-user/README.md).

## Usage

1. Run `/supi-improve [draft]` while Pi is idle.
2. Enter or edit the draft in the form. Text after the command fills the form.
3. Confirm the draft. The command copies it to the main editor before the improvement starts.
4. Answer the clarification questions if the model asks some. There is at most one form.
5. Review the proposal. Accept it to replace the editor text, or dismiss it to keep the confirmed draft.
6. Make further changes in the main editor, then submit the request yourself.

Pi clears the main editor when you enter the command. The command cannot restore that text, so give the draft as command text or type it in the form.

Acceptance does not submit the request. Dismissal, cancellation, an error, or an unchanged result keeps the confirmed draft in the editor. There is no undo action. When the agent starts, or you switch, fork, or compact the session, the command stops.

Each run is independent: it does not open a Pi child session and does not carry its conversation into the next run.

## Settings

Open `/supi-settings` → **Prompt improver**.

| Setting | Config key | Default | Effect |
|---|---|---|---|
| **Improver model** | `promptImprover.model` | `disabled` | The model that `/supi-improve` uses. The picker lists only your scoped models; save them with `/scoped-models` or Pi's `enabledModels` setting. With `disabled`, the command sends no request. It never falls back to the main model. |

Without `supi-settings`, set the key as `provider/model-id` in your SuPi config (`<agent-dir>/supi/config.json` for all projects, or `.pi/supi/config.json` for a project; see [global config file](../../README.md#global-config-file)). A project value applies only in a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`.

```json
{
  "promptImprover": {
    "model": "anthropic/claude-sonnet-4-5"
  }
}
```

## Context cost

This package adds nothing to the requests of your conversation; it sends its own requests to the improver model. Nothing enters your conversation: the accepted proposal goes to the editor, and you decide whether to send it. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | None |
| Outside your conversation | Each `/supi-improve` sends one request to the improver model, and a second one after clarification questions. A request contains your draft, ~700 tokens of instructions, and at most ~7,000 tokens of background; the model can answer with up to 4,096 tokens. |

To stop the cost, set **Improver model** to `disabled`.

## Privacy

The improver model's provider receives the confirmed draft and the background categories that the proposal screen shows. The background can include project guidance that Pi already loaded, recent user and assistant text, and one session summary. It does not include tool results, tool arguments, skills, or the full system prompt. The command does not read files, call tools, or use the web.

The draft sets the intent of the request. The background only helps the model understand it, and assistant messages count as claims, not as verified facts.

By default, the package keeps no drafts, answers, or proposals. Pi can keep the command text in its normal history. The retention rules of your provider apply.

### Optional diagnostics

Diagnostics are off by default. To turn them on, install [`supi-debug`](../supi-debug/README.md) and turn on **Debug → Enabled** in `/supi-settings`. Events stay in memory, and `supi-debug` also writes them to the current Pi session file.

Diagnostics can contain private content: the confirmed draft, the selected background, the prepared request, the provider response, the questions and answers, the proposal, and error details. Secret redaction is best-effort. Review the content before you share a session file. Setting **Agent Access** to `off` blocks the agent's `debug` tool but does not stop capture. Turn **Enabled** off to stop new capture; events that are already in a session file stay there. The [diagnostics contract](SPEC.md#opt-in-diagnostics) lists the size limits.

Run `/supi-debug source=prompt-improver` to show the events. For an earlier session, add `sessionFile=<path>`. The report shows the content in your session, so keep the session file private.

## Limits

- `/supi-improve` works only in the interactive terminal UI, while the agent is idle and no messages are queued.
- Input is text only. Expanded text pastes work. The command does not read files whose paths are in the draft, and it rejects unresolved Pi paste markers. It cannot detect every attachment from custom editors.
- Draft: at most 32,000 characters.
- Background: at most 12,000 characters of project guidance, 12,000 characters from the last 12 messages, and 4,000 characters of one session summary.
- Before each request, the command checks that everything fits the model's context window. It drops background when necessary. If the draft and answers still do not fit, it stops and keeps the confirmed draft. It does not shorten the draft or answers, ask a second round of questions, or retry a request that failed.

## Troubleshooting

- **"Select an improver model in /supi-settings before you start."** Set **Improver model** in `/supi-settings` → **Prompt improver**.
- **"The configured improver model is not available in the current model scope."** or an empty picker. Add the model to your scoped models with `/scoped-models`, and check that Pi has credentials for its provider.
- **"Prompt improvement needs an idle TUI session with no pending work."** Start Pi in the interactive terminal UI, and wait until the agent finishes and the queue is empty.
