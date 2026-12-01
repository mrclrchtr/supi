# Changelog

## [16.2.0]

- Consulting now offers the Antigravity `gemini-4-hydrogen-low`, `-medium`, `-high`, and `-xhigh` models instead of the retired `gemini-3.8-flash-*` and `gemini-3.1-pro-high` models. This removes the warning that no supported curated Antigravity model is available. Conversation Handles created with a retired model are rejected; start a new Consultation instead.

## [15.0.0]

- In RPC, the footer shows a static `⠋` while Consulting checks agent availability at session start, instead of sending a `setStatus` record about every 80 ms. The TUI animation is unchanged.

## [14.0.0]

- The SuPi footer shows the Consulting icon (`✦`, or its spinner while checking) before the model name instead of at the end of the stats line.

## [13.0.0]

- Warns once per session start or reload when the global or project configuration still has the ignored `antigravity` section. The warning names `consulting.agentToolEnabled`, its effective value, and how to keep an old disabled setting ([#466](https://github.com/mrclrchtr/supi/issues/466)).

## [12.0.0]

- `consulting_run` now declares tool annotations that mark it as open-world and not read-only, for permission extensions that read `pi.getAllTools()` ([#582](https://github.com/mrclrchtr/supi/issues/582)).

## [11.3.0]

- Added package-specific release notes for bounded agent consultations.
- Consultations now use an explicit read-only Antigravity tool selection for web search, direct URL reading, and workspace inspection, with structured completion and observed source evidence.
- Follow-ups that ask the agent not to use tools no longer fail with an unverifiable answer.
- Reading cached web pages no longer reports workspace use or a misleading workspace warning.
- Requires Antigravity CLI `1.4.9` or newer. Start a new Consultation after upgrading: existing default-agent Conversation Handles cannot gain the new tools; they are rejected before process startup, retired, and recorded as `info`-level `consultation.rejected` Debug events instead of errors.
