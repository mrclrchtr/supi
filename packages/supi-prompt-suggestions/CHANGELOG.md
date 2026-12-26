# Changelog

## [23.0.0]

- Suggestions for English messages now stay in English instead of switching to German.

## [21.0.0]

- **Breaking:** The global **Prompt suggestions** model setting now follows Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [20.3.0]

- Ghost text stays clear of autocomplete menus and disappears when the shared editor is released.

## [20.0.0]

- **Breaking:** a project's `promptSuggestions.model` applies only in a trusted project. A project counts as trusted when Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; Pi trusts a project with only `.pi/supi/` without asking. Otherwise your global model applies and Pi warns once per session. To keep project values in your own repository, run `/trust` in it once, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753)).

## [16.1.0]

- After you accept a suggestion with `Tab` or `→`, deleting all editor text brings the suggestion back as ghost text, as it already did after typing.

## [16.0.0]

- Suggestion requests are now one-shot requests: the model provider keeps no conversation state for them. With `claude-code` models, an idle `claude` process (about 235 MB) no longer remains for up to five minutes after each suggestion ([#692](https://github.com/mrclrchtr/supi/issues/692)).

## [15.0.0]

- When suggestion generation ends, its status entry is removed instead of being set to empty text, so no blank status line remains in the footer ([#663](https://github.com/mrclrchtr/supi/issues/663)).

## [14.1.0]

- Suggestions are shorter and read like a message you would type: no lead-ins such as "I'd say:", no copied long commands, and no steps the assistant did not mention. They follow the language of the assistant's message. Suggestions no longer announce what you are about to do, such as "I'll check…", and appear more often instead of being dropped.
- Suggestions answer yes/no questions directly ("Nein, nicht zurücksetzen. Committe direkt.") instead of echoing the assistant's question back ("Darf ich …?"), and no longer switch to English for replies to German messages.
- Suggestions no longer answer in the assistant's voice ("I'll read the file first…") when the assistant's message contains `@name` text such as `@variant` or `@mixin`. With `claude-code` models, such text was read as a file mention.

## [14.0.0]

- Navigating the session tree, with `/tree` or from an extension command, now clears a pending or shown suggestion; it answered the branch you left. No new suggestion is generated after navigation. Runs whose result the session abandons, such as `/supi-tooling-retro`, no longer request a suggestion, so no ghost text answering the retrospective report appears afterwards ([#623](https://github.com/mrclrchtr/supi/issues/623)).

## [11.4.0]

- Suggestions now predict your next message, preferring commands such as "push it" over questions, instead of continuing in the assistant's voice. When the assistant asked a question, the suggestion answers it as a command.

## [11.3.0]

- Added package-specific release notes for model-powered prompt suggestions.
