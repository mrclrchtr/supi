<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-insights">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-insights/assets/social-preview.png" alt="SuPi Insights" width="100%">
  </a>
</div>

# @mrclrchtr/supi-insights — Usage Reports from Your Past Pi Sessions

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-insights)](https://www.npmjs.com/package/@mrclrchtr/supi-insights)

See how you work with the [Pi coding agent](https://github.com/earendil-works/pi). `/supi-insights` reads your past sessions in all projects and writes an HTML report: what you work on, what goes well, where you and the agent lose time, and what to try next.

| | |
|---|---|
| For | You: the `/supi-insights` command and an **Insights** page in `/supi-settings` |
| Context cost | None in every request. A run sends model requests outside your conversation: one for each new session (at most 50 by default) and 8 for the report ([details](#context-cost)) |
| Needs | A model that Pi can use. The report sends parts of your session transcripts to that model's provider. |
| Status | Beta, not part of the Recommended release stack |

![Insights summary in Pi](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-insights-cli.png)

## Install

```bash
pi install npm:@mrclrchtr/supi-insights
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## Usage

Run the command in Pi:

```text
/supi-insights
```

The command reads all sessions of your Pi installation, from all projects, and shows its progress in the status line. A first run can take several minutes and many model requests; later runs reuse the cached results. When it is done, Pi shows a summary with session, message, hour, and commit counts. Expand the summary to see **What's working**, **Quick wins**, and the link to the full report.

![Insights HTML report](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-insights-1.png)

The HTML report can contain these sections:

- At a glance: what works, what slows you down, quick wins, and workflows to prepare for
- Project areas and your interaction style
- What works well and where friction occurs
- Suggestions and future opportunities
- Charts for tools, languages, goals, outcomes, satisfaction, response times, time of day, and sessions that ran at the same time

![Insights HTML report detail](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-insights-2.png)

### Which sessions are in the report

- The command analyzes the most recent sessions, 200 by default (**Max sessions to analyze**).
- Sessions with fewer than 2 user messages or shorter than 1 minute are not in the report.
- Only the active branch of each session file counts. When several files have the same session id, the one with the most user messages counts.
- Each run extracts facets (goal, outcome, satisfaction, friction, and a short summary) for at most 50 new sessions by default (**Max facet extractions**). Sessions that already have cached facets do not count against this limit, so repeated runs cover more sessions.
- Sessions that the model classifies as warm-up only are removed after extraction.

## Settings

The **Insights** page in `/supi-settings` (config section `insights`) has these settings. The command reads them each time it runs. A project's session and facet limits apply only in a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`; **Enable insights** applies from any project.

| Setting | Key | Default | Effect |
|---|---|---|---|
| Enable insights | `enabled` | on | Off makes `/supi-insights` show a warning instead of a report |
| Max sessions to analyze | `maxSessions` | `200` | Most recent sessions in the report (50, 100, 200, or 500) |
| Max facet extractions | `maxFacets` | `50` | New sessions that one run sends to the model (20, 50, or 100) |

## Context cost

The package adds no tools or prompt text. Its cost is model requests when you run `/supi-insights`. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | None |
| When used | One run adds a one-line stats summary to the conversation, ~30 tokens |
| Outside your conversation | Each run uses your current model, or the first available model. It sends one request for each new session, at most **Max facet extractions**, with a shortened transcript: user messages up to 500 characters, assistant text up to 300 characters, and tool names. A transcript longer than 30,000 characters is first summarized in parts of 25,000 characters, one request per part. Then 8 requests write the report from the totals and at most 50 session summaries. A failed request is tried up to 2 more times. |

To reduce the cost, lower **Max facet extractions**. Cached sessions are not sent again.

## Requirements, limits, and privacy

- **Data sent to the provider:** the shortened transcripts contain your prompts, the agent's answers, tool names, and project paths of all projects. Do not run the command when your sessions contain data that must not go to your model provider.
- **Files written:** the reports, `report-<time>.html`, go to `~/.pi/agent/supi/insights/` (Pi's agent directory). The cached session data goes to its `meta/` and `facets/` subdirectories. The files are readable only by your user. Delete the directory to remove the reports and the cache.
- **Sharing:** the report contains project names, session summaries, and friction details. Read it before you share it.
- **Network when you open the report:** the HTML file loads the Inter font from Google Fonts.
- A session file that changed since the last run is analyzed again; the cache key includes the file path and the modification time.
- The command never changes session files.

## Troubleshooting

- **"Insights are disabled"**: turn on **Insights → Enable insights** in `/supi-settings`.
- **"No sessions found to analyze"**: Pi found no session files of your installation.
- **The summary shows "facet extractions failed" or "insight sections unavailable"**: some model requests failed or returned invalid JSON. The report has less detail for those sessions or leaves those sections out. Run the command again; it extracts only the missing facets.
