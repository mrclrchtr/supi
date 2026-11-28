# Changelog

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
