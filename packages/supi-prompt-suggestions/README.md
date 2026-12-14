<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-prompt-suggestions">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-prompt-suggestions/assets/social-preview.png" alt="SuPi Prompt Suggestions" width="100%">
  </a>
</div>

# @mrclrchtr/supi-prompt-suggestions — Next-Prompt Suggestions for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-prompt-suggestions)](https://www.npmjs.com/package/@mrclrchtr/supi-prompt-suggestions)

Suggests your next prompt as dim ghost text in the [Pi](https://github.com/earendil-works/pi) editor after each agent run, so you can answer the agent's question or give the obvious next instruction with one key.

| | |
|---|---|
| For | You: ghost text in the editor and a **Prompt suggestions** page in `/supi-settings`. The agent sees nothing. |
| Context cost | None. Each suggestion is one small request to a model that you select, outside your conversation ([details](#context-cost)). |
| Needs | A suggestion model from Pi's scoped models (`/scoped-models`). Optional: [`supi-settings`](../supi-settings/README.md) to select it from `/supi-settings`. Off until you select a model. |
| Status | Recommended release stack |

<p align="center">
  <a href="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-prompt-suggestions/assets/demo.mp4">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-prompt-suggestions/assets/demo.gif" width="100%" alt="Demo of ghost-text prompt suggestions">
  </a>
</p>

## Install

```bash
pi install npm:@mrclrchtr/supi-prompt-suggestions
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## Usage

Select a suggestion model (see [Settings](#settings)). After the agent finishes a run, a spinner shows while the model writes a suggestion. The suggestion then shows as ghost text in the empty editor.

![Suggested next prompt shown as ghost text in the empty editor](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-prompt-suggestions.png)

Suggestions are short replies in your voice and in the language of the agent's last message, for example "Option 2.", "Run it yourself.", or "Commit.". When no reply fits, no suggestion shows.

| Key | Action |
|-----|--------|
| `→` (Right Arrow) or `Tab` | Insert the suggestion into the editor. It is not sent, so you can edit it first. |
| `Esc` | Dismiss the suggestion |
| Any other input | Hide the suggestion and type normally |
| Delete all editor text | Show the hidden or inserted suggestion again |

A suggestion stays available until you dismiss it, start new agent work, or move to another point with `/tree`.

A suggestion is made only when:

- the run ended with a normal final answer, not with an error or a cancel
- the editor is empty when the run ends and when the suggestion is ready
- Pi runs in the interactive terminal UI; print, JSON, and RPC mode get no suggestions

## Settings

Open `/supi-settings` → **Prompt suggestions**.

| Setting | Config key | Default | Effect |
|---|---|---|---|
| **Suggestion model** | `promptSuggestions.model` | `disabled` | The model that writes suggestions, as `provider/model-id`, or `disabled` |
| **Input frame** | `promptSuggestions.inputFrame` | `false` | Show a rounded border and a colored π prompt in the main editor, even with suggestions disabled |

The picker lists the models in Pi's `enabledModels` setting, which `/scoped-models` saves. When that list is empty, you can only select `disabled`. Pick a cheap, fast model.

Without `supi-settings`, set the keys in your SuPi config: `~/.pi/agent/supi/config.json` for all projects, or `.pi/supi/config.json` for one project. The frame can be set in any project. A project model overrides the global model only in a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`.

```json
{
  "promptSuggestions": {
    "model": "<provider>/<model-id>",
    "inputFrame": true
  }
}
```

The frame changes immediately. The next suggestion uses the selected model. Neither change needs `/reload`.

## Context cost

This package adds nothing to the requests of your conversation. When you select a suggestion model, each suggestion is a separate model request that your provider bills. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | None |
| Outside your conversation | One request of at most ~2,250 tokens to the suggestion model after each agent run that ends with a final answer: ~250 tokens of instructions and at most the last 8,000 characters (~2,000 tokens) of the agent's message. The answer is a few words. |

To remove the cost, set **Suggestion model** to `disabled`.

## Privacy and limits

- The suggestion model gets only fixed instructions and the last 8,000 characters of the agent's last message. It does not get the rest of the conversation, tool results, file contents, or project or session metadata.
- Pi sends the request with the authentication and provider settings of the selected model; the package does not read or copy credentials.
- The request carries an opaque provider-routing ID, derived from the Pi session, the provider, and the model. It is not part of the prompt.
- The package replaces Pi's editor with its own editor. Another extension that also replaces the editor can conflict with it: depending on the load order, one of the two editors is lost. Your `↑` prompt history stays available after `/reload`.

## Troubleshooting

If no suggestion shows:

- Check that **Suggestion model** is not `disabled`, and that the model is still in Pi's scoped models for this project.
- Keep the editor empty while the agent finishes and while the spinner shows.
- Wait for the spinner to stop. A request stops after 20 seconds.
- The model can decide that no reply fits. Try a cheaper or faster model when this happens often.

When a request fails, one warning shows the model and the cause: selected model is unavailable, authentication failed, billing failed, quota exceeded, rate limit exceeded, request timed out, or provider request failed, with the HTTP status when known. The warning contains no provider response text. More failures of the same model in the same session stay quiet until a request succeeds, you change the setting, a new session starts, or you run `/reload`.

For authentication failures, check the login or API key of the selected model in Pi.

## For extension authors

The `./api` export contains only the config type `PromptSuggestionsConfig`, the shape of the `promptSuggestions` config section. See [`src/api.ts`](src/api.ts).

```ts
import type { PromptSuggestionsConfig } from "@mrclrchtr/supi-prompt-suggestions/api";
```
