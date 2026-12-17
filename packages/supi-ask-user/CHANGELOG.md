# Changelog

## [22.0.0]

- **Breaking:** Global `ask-user` model guidance overrides for `ask_user` now follow Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [21.0.0]

- `ask_user` now opens choice questions without a retry when the agent supplies `options` but omits `type: "choice"`.

## [20.0.0]

- Project overrides of the `ask_user` prompt text now also apply after you save a decision with `/trust`, not only when the project has `.pi/settings.json` ([#753](https://github.com/mrclrchtr/supi/issues/753)).

## [19.0.0]

- An unanswered question no longer turns the result into "needs discussion". The agent now gets one line per question in form order, with `(unanswered)` for a question without an answer, and no interpretation. Say what you want to discuss in a form, question, or option comment ([#738](https://github.com/mrclrchtr/supi/issues/738)).
- The result in the chat shows `Submitted · 1/2 answered` instead of `Needs discussion · 1/2 answered`.
- **Breaking:** the `outcome` field (`"submitted" | "needs_discussion"`) is removed from `AskUserOutcome` and from the tool result `details`, and `AskUserOutcomeKind` is no longer exported from `./api`. Migration: read `responses[].answer.answered` instead; a form result is recognized by its `responses` array.

## [18.0.0]

- The `ask_user` description no longer says that codemode scripts cannot call the tool. Pi's `codemode` already lists only the tools a script can call, and a measurement found no benefit in a hint ([#728](https://github.com/mrclrchtr/supi/issues/728)).
- The system prompt no longer repeats `ask_user` schema and result details as a guideline.

## [16.1.0]

- In text answers and comments, `Ctrl+V` (`app.clipboard.pasteImage`) now pastes from the clipboard like Pi's prompt: a screenshot is inserted as a temporary image path, copied files as their paths, and other content as text. Wayland-only and WSL sessions are not supported yet.
- Inside a Herdr TUI pane, a waiting `ask_user` form no longer adds `●` to the terminal title or rings the bell; Herdr shows the pane as blocked instead ([#699](https://github.com/mrclrchtr/supi/issues/699)). The same applies in the Herdr desktop app ([#701](https://github.com/mrclrchtr/supi/issues/701)).
- `openAskUserForm()` accepts `pi` to announce the open form as waiting for the user, so a Herdr pane shows it as blocked.

## [12.0.0]

- **Breaking:** `ask_user` rejects unknown fields on the form, its questions, and their options instead of ignoring them.
- `ask_user` now declares read-only tool annotations, so permission extensions that read `pi.getAllTools()` do not ask for confirmation before showing a form ([#582](https://github.com/mrclrchtr/supi/issues/582)).

## [11.4.0]

- Overlay forms now report Pi as waiting for your answer on terminals that show program status, like inline forms.

## [11.3.0]

- Added package-specific release notes for structured questions and reusable decision forms.
