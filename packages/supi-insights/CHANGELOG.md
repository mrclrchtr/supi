# Changelog

## [21.0.0]

- **Breaking:** Global **Insights** settings now follow Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [20.0.0]

- **Breaking:** a project's `insights.maxSessions` and `insights.maxFacets` apply only in a trusted project, because they set how many model requests a report makes. A project counts as trusted when Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; Pi trusts a project with only `.pi/supi/` without asking. `insights.enabled` applies from any project. To keep project values in your own repository, run `/trust` in it once, then `/reload` ([#753](https://github.com/mrclrchtr/supi/issues/753)).

## [16.0.0]

- `/supi-insights` model requests are now one-shot requests: the model provider keeps no conversation state for them. With `claude-code` models, no idle `claude` processes remain after a report ([#692](https://github.com/mrclrchtr/supi/issues/692)).

## [14.0.0]

- The `/supi-insights` result message now shows a `PI Insights` stats line instead of the raw `[supi-insights-report]` header. Expand it to see the At-a-Glance summary and the report link, which were previously never displayed.

## [11.3.0]

- Added package-specific release notes for historical session analysis and HTML reports.
