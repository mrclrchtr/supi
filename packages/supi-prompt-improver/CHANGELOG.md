# Changelog

## [21.0.0]

- **Breaking:** The global **Prompt improver** model setting now follows Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [20.0.0]

- **Breaking:** a project's `promptImprover.model` applies only in a trusted project. A project counts as trusted when Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; Pi trusts a project with only `.pi/supi/` without asking. Otherwise your global model applies and Pi warns once per session. To keep project values in your own repository, run `/trust` in it once, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753)).

## [16.1.0]

- The review of an improved request reports pi as waiting for your answer, so terminals with program status (OSC 7501) show that the proposal is ready while you look elsewhere.

## [16.0.0]

- `/supi-improve` requests are now one-shot requests: the model provider keeps no conversation state for them. With `claude-code` models, no idle `claude` process remains after an improvement ([#692](https://github.com/mrclrchtr/supi/issues/692)).

## [15.0.0]

- **Breaking:** the package no longer loads the `ask_user` tool. `/supi-improve` still opens its clarification form, which ships inside the package. Migration: to keep the `ask_user` tool, install it separately with `pi install npm:@mrclrchtr/supi-ask-user` ([#665](https://github.com/mrclrchtr/supi/issues/665)).

## [11.4.0]

- Clarifying-question forms now report Pi as waiting for your answer on terminals that show program status.

## [11.3.0]

- Added package-specific release notes for prompt improvement and its bundled decision forms.
