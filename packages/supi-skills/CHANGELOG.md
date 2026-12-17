# Changelog

## [21.0.0]

- **Breaking:** Global **Skills** Model Invocation choices in SuPi config now follow Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [20.0.0]

- **Breaking:** project Model Invocation choices for skills apply only in a trusted project. A project counts as trusted when Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; Pi trusts a project with only `.pi/supi/` without asking. To keep project values in your own repository, run `/trust` in it once, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753)).

## [18.0.0]

- Changing whether a skill loads in `/supi-settings` now offers a reload when you close the screen, instead of a notice after each change.

## [11.3.0]

- Added package-specific release notes for skill controls and input shortcuts.
