# Bash batch report

Local comparison for [#900](https://github.com/mrclrchtr/supi/issues/900). Run from the repository root. The [report](../../scripts/bash-batch-report.mjs) reads Pi session JSONL recursively and prints only aggregate JSON. It never evaluates saved code, opens logged output paths, or sends data elsewhere.

## Cohorts

```bash
# Baseline: main checkouts and numbered worktrees, UTC, exclusive end.
node scripts/bash-batch-report.mjs --since 2026-11-19 --until 2026-12-20 \
  ~/.pi/agent/sessions/--Users-mrclrchtr-Development-mrclrchtr-{supi,devkit}{,-wt[0-9]*}--
```

For comparison, choose a separate local directory **before** collecting comparable work. Start a fresh Pi process for each session with SuPi Debug and SuPi Codemode loaded:

```bash
SUPI_LOG_STATUS=1 pi --session-dir "$HOME/.pi/bash-batch-cohort"
```

Append `--active-dir "$HOME/.pi/bash-batch-cohort"` (repeatable) to the baseline command. Include every file, even sessions with no helper calls. Do not select by use or date. Baseline dates apply only to positional directories. Do not resume, reload, fork, switch branches or change tools during collection. Keep the standard SuPi tool definitions and Pi prompt sections. [Load status](../../packages/supi-debug/src/status-log.ts) writes names and cwd to local stderr and a non-context session entry, not tool arguments. No prompt or inline budget change is needed.

The report requires a single version 2 `supi-status` resource-discovery snapshot registering `bash_batch` before the first system message. Pi records active Bash and Codemode in `toolsAdded` (even in Codemode-only mode). The first system message must declare both and list SuPi's [batch namespace](../../packages/supi-codemode/src/tool/namespace.ts) in `sections.codemode`. Pi lists namespaces rather than individual nested tools by default; the namespace alone is not proof. This measures availability at prompt start, not permission for any particular command.

`coverage` counts confirmed and excluded files. `unparsable` is the subset of excluded files with invalid JSON; rerun after active sessions finish writing. Missing proof, unreadable JSON, broken or branching ancestry, inherited sessions, repeated snapshots, relevant tool removals or a Codemode section replacement without the namespace exclude the entire file. Unrelated patches preserve proof. Unrecorded runtime changes cannot be detected. Without confirmed files the report omits `after` and `targets`.

## Counting rules

- Count outer assistant tool calls once per ID per cohort. An active day is a UTC date with an eligible batch. The baseline includes all branches; neither cohort includes nested checkpoints. Missing or malformed records can reduce coverage.
- `multiBash`: Codemode scripts with at least two inferred Bash calls, including mixed or serial scripts. `pure`: Bash only, in one `Promise.allSettled` or `Promise.all` group. This proxies independence, not shell semantics or actual executions. `saved` is the pure subset recognized via `eval(load(key))([...])` after a literal `store` of a Bash `Promise.allSettled` map in that file. Aliases, dynamic arrays, other wrapper shapes and branch-specific state may be missed or misclassified.
- `helperCalls` counts direct `bash_batch` and nested `tools.bash_batch` calls, not commands. `helperCommands` sums known `commands` array lengths. `adopted` counts an outer call with one helper, at least two known commands and no other tools. Mixed scripts do not contribute to eligible sizes. `eligible = pure + adopted`; adoption is `adopted / eligible`. Wrapper share is `saved / eligible`, retaining comparable helper replacements in the denominator.
- Sizes are nearest-rank median and p90 UTF-16 code units per eligible call: Codemode source (direct helper: serialized arguments), and matched outer result text including path references. Missing results are not zeros. `paths` counts explicit full-output fields or clipping notices with absolute paths; `followupReads` counts subsequent exact literal `read` paths in that file. Dynamic reads and shell access are not covered. These are **not tokens**: turn-level provider usage cannot isolate batch source or result tokens.
- Require at least 14 active days **and** 300 eligible calls after rollout. Targets: wrapper share down at least 75% relatively, adoption at least 50%, median result size up at most 10%, p90 down at least 25%. `targets` changes are fractional, not percentage points. Undefined comparisons cannot pass.

## Local baseline, 2026-11-19 through 2026-12-19

| Measure | SuPi + devkit |
| --- | ---: |
| Active days / Codemode calls | 7 / 4,982 |
| Multi-Bash scripts / pure batches / saved subset | 1,790 / 1,293 / 910 |
| Wrapper share | 70.38% |
| Helper calls | 0 |
| Source median / p90 (1,293 calls) | 328 / 634 |
| Result median / p90 (1,292 matched) | 2,051 / 8,781 |
| Detected paths / follow-up reads | 0 / 0 |
