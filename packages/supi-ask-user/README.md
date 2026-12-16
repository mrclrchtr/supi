<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-ask-user">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-ask-user/assets/social-preview.png" alt="SuPi Ask User" width="100%">
  </a>
</div>

# @mrclrchtr/supi-ask-user — Decision Forms for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-ask-user)](https://www.npmjs.com/package/@mrclrchtr/supi-ask-user)

When the [Pi coding agent](https://github.com/earendil-works/pi) needs a decision from you, it asks in a keyboard form instead of guessing. You choose options, type answers, add comments, and review everything before the agent continues.

| | |
|---|---|
| For | The agent: the `ask_user` tool. You: a form in the terminal where you answer. |
| Context cost | ~600 tokens in every request ([details](#context-cost)) |
| Needs | Pi's interactive terminal UI. No binary, service, or API key. |
| Status | Recommended release stack |

![Agent asking one form with a single choice, a multi-select, a text answer, and a review step](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-ask-user.gif)

## Install

```bash
pi install npm:@mrclrchtr/supi-ask-user
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## Usage

The agent opens a form when a decision blocks its work and it cannot find the answer itself. It is told not to use the form for status updates, broad surveys, or facts it can find in the repository. You can also ask for a form:

- "Before you set up the project, ask me about the package manager, test runner, and linter."
- "If you find product decisions during the implementation, collect them in one form."
- "Show the trade-offs of each migration option before I choose."
- "Ask me which findings to fix, and let me comment on each one."

One form holds one decision with one or more related questions:

- **Choice questions** — select one option, or several options in a multi-select question. When you move to an option, its details, such as trade-offs or code samples, show beside the list on wide terminals and below it on narrow terminals.
- **Text questions** — type a free-form answer.
- **Recommendations** — the agent can preselect or prefill a suggested answer. You can change it. A single-choice question without a recommendation starts with the first option selected; a multi-select question starts with no selection.
- **Comments** — add a comment to the form, to a question, or to an option, selected or not. A comment on an option stays when you clear the selection.
- **Unanswered questions** — you can mark a question unanswered and still submit. The agent sees `(unanswered)` and does not guess why; add a comment to tell it.
- **Review** — after the last question, a review screen shows all answers, comments, and unanswered questions. Select a row to edit it, then submit.

The agent waits while the form is open and continues with your answers. Only one form can be open at a time.

<table>
  <tr>
    <td align="center">
      <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-ask-user/assets/ask-user-choice-details.png" width="100%" alt="Single-choice decision with a recommendation and side-by-side details" />
      <br/>Single choice with recommendation and details
    </td>
    <td align="center">
      <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-ask-user/assets/ask-user-multi-choice-details.png" width="100%" alt="Multi-select decision with recommendations and side-by-side details" />
      <br/>Multi-select with recommendation and details
    </td>
  </tr>
  <tr>
    <td align="center">
      <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-ask-user/assets/ask-user-text-input.png" width="100%" alt="Free-form text answer prefilled with a recommendation" />
      <br/>Text answer with a recommendation
    </td>
    <td align="center">
      <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-ask-user/assets/ask-user-question-comment.png" width="100%" alt="Question comment editor" />
      <br/>Question comment
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-ask-user/assets/ask-user-review-form-comment.png" width="70%" alt="Review screen showing answers, an unanswered question, and a form comment" />
      <br/>Review answers, comments, and unanswered questions
    </td>
  </tr>
</table>

### Keyboard controls

The form shows the keys for the current screen at the bottom.

| Key | Action |
|---|---|
| `↑` `↓` | Move through options or review rows; at the first or last row, scroll the content around it |
| `Space` | Select a single choice, or select or clear a multi-select option |
| `Enter` | Accept the answer and go to the next question, save text or a comment, edit a review row, or submit the form |
| `←` `→` | Go to the previous or next choice question; `←` goes back from the review |
| `Tab` / `Shift+Tab` | Go to the next or previous question |
| `c` / `Alt+C` | Comment on the question (`Alt+C` in text questions) |
| `n` | Comment on the focused option |
| `u` / `Alt+U` | Mark the question unanswered (`Alt+U` in text questions) |
| `Page Up` / `Page Down` | Scroll a form that is taller than its space; use `Alt+Page Up` / `Alt+Page Down` while you edit text or a comment |
| `Ctrl+V` | In text answers and comments, paste like in Pi's prompt: copied files as paths, a screenshot as the path of a temporary image, otherwise text. The key follows your `app.clipboard.pasteImage` keybinding. |
| `Esc` | Cancel the form; in a comment editor, discard the unsaved comment and go back |

The form uses up to 85% of the terminal height, at most 36 rows, and keeps the focused row visible. Text answers and comments use your custom editor from another extension, such as a Vim-mode editor, when it is compatible, and Pi's default editor when it is not.

### After the form

- **Submit:** the agent gets your answers and comments as text and continues.
- **Cancel (`Esc`):** the current agent turn stops. No answer is recorded.
- Completed forms have the label `decision` in `/tree`, so you can find them later. In the chat, the result stays visible; expand it with `Ctrl+O` (`app.tools.expand`) to read all answers. This does not open the form again.

## Settings

The package has no page in `/supi-settings`.

**Model guidance.** You can change the description and usage rules that the model gets for `ask_user`, for example to add a rule of your team. Use the config section `ask-user` and the tool name `ask_user`; see [Change the guidance for a tool](../../README.md#change-the-guidance-for-a-tool).

## Context cost

The `ask_user` tool declaration is part of every request in an interactive session. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~600 tokens for `ask_user` |
| When used | One form adds the questions that the agent writes and your answers and comments as text, normally a few hundred tokens |

To reduce the cost, hide `ask_user` for one session with `/supi-capabilities` from `supi-extras`, or uninstall the package. Changed model guidance can make the cost larger or smaller.

## Requirements, limits, and privacy

- `ask_user` is available only in Pi's interactive terminal UI. In RPC, JSON, and print mode, Pi does not offer the tool to the model, and the package adds no context cost there.
- The agent cannot run other tool calls at the same time as an open form.
- Pi stores the questions, your answers, and your comments in the session file. The model gets a text summary of your answers and comments. Very long answers are truncated in that summary; the complete answers stay in the session.
- The package sends no network requests and starts no processes. A pasted screenshot is saved as a temporary image file, as in Pi's prompt.

## For extension authors

Other extensions can open the same form without the `ask_user` tool, for example to ask clarification questions in a command. `supi-agent` and `supi-prompt-improver` use it this way. Import from `@mrclrchtr/supi-ask-user/api`:

- `normalizeQuestionnaire()` validates the questions (`AskUserParamsSchema`) and throws `AskUserValidationError`. Questions with `options` can omit `type: "choice"`. Text questions require `type: "text"`.
- `openAskUserForm()` opens the form, shares the one-form lock with the tool, and returns the answers or a cancel or abort result. It does not write to the session or stop the agent turn; the caller does that. Pass `pi` to mark the session as waiting for the user, for example for Herdr.
- `AskUserController` holds the form state without UI.

```ts
import { normalizeQuestionnaire, openAskUserForm } from "@mrclrchtr/supi-ask-user/api";

const questionnaire = normalizeQuestionnaire({
  questions: [{ type: "text", id: "notes", header: "Notes", prompt: "What must the agent know?" }],
});
const result = await openAskUserForm(questionnaire, { ui: ctx.ui, signal: ctx.signal, pi });
```

List the package in `dependencies` and `bundledDependencies` of your Pi package, and declare `typebox` and the Pi packages as peer dependencies with a `"*"` range ([Declare dependencies](https://github.com/earendil-works/pi/blob/main/docs/packages.md#declare-dependencies)). The package ships TypeScript source. See [`src/api.ts`](src/api.ts) and [`src/form-api.ts`](src/form-api.ts) for the full contract.
