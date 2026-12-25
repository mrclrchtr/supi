# Spill long Review reports to a file read by Pi's read tool

[ADR 0027](0027-show-a-review-overview-first.md) supersedes the size threshold, inline report head and instruction to read the entire remainder for normal delivery. The private file mechanism, retention and removal of `review_output` still apply.

Review kept complete parent-facing reports in a bounded in-memory artifact store and paged them through its own `review_output` tool (ADR 0005). We replace both with the spill pattern that Pi's extension docs recommend and that Agent already uses: `review_run` and `agent_result` return the report up to Pi's tool output limits (50 KB or 2,000 lines, minus a reserve for the Post-Review Policy). `truncateHeadToSpill` from `@mrclrchtr/supi-core/spill` keeps the head of a longer report at a line boundary and writes its complete text to a private, content-addressed spill file. The notice names the file and the `read` offset of the first unseen line, and the Post-Review Policy tells the containing Agent to read the rest before it responds. This removes one tool from every request, shares one mechanism with Agent, and keeps late-collected Background Review reports readable.

The limit follows session-log evidence. Over 250 Review reports, the largest had 38,104 characters, and the Agent read 90% of the paged reports to the end. A 12,000-character page therefore saved little context but cost an extra turn. At Pi's limit, every measured report fits inline, and the spill file is a safety net.

## Considered options

- **Keep `review_output` paging.** Rejected: it costs a tool declaration in every request, it duplicates Pi's `read` paging, and artifacts expired after 30 minutes, on reload, and on a branch change, which lost late-collected reports.
- **Keep the 12,000-character inline page and spill the rest.** Rejected: most reports with findings would still need a second turn to read the rest.

## Consequences

- Breaking: the `review_output` tool is removed.
- Codemode scripts no longer get the complete report in one call; they read the spill file with `tools.read` in pages of at most 2,000 lines or 50 KB.
- Reports no longer disappear on a session branch change. Spill files are readable only by the current user, are never deleted by SuPi, and live until the OS purges its temporary directory.
- When the spill write fails, the result keeps the head, records a warning debug event, and the Post-Review Policy says that findings may be missing. Review never drops findings silently.
- `review_audit` keeps its own paging: it reads persisted replays, not parent-facing reports.
