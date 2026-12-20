# Bash batch report

Local comparison for [#900](https://github.com/mrclrchtr/supi/issues/900). Run from the repository root. The [report](../../scripts/bash-batch-report.mjs) reads Pi session JSONL recursively and prints only aggregate JSON. It never evaluates saved code, opens logged output paths, or sends data elsewhere.

## Cohorts

```bash
# Baseline: main checkouts and numbered worktrees, UTC, exclusive end.
node scripts/bash-batch-report.mjs --since 2026-11-19 --until 2026-12-20 \
  ~/.pi/agent/sessions/--Users-mrclrchtr-Development-mrclrchtr-{supi,devkit}{,-wt[0-9]*}--
```

For the comparison, append `--active-dir /path/to/confirmed-active-sessions` (repeatable). Use a separate directory for fresh sessions with `bash_batch` available, verified at collection time. Include **all** such sessions, even those with no helper calls. Do not select by observed use or treat a rollout date as availability. Keep the projects and workload comparable. Baseline dates apply only to positional directories; the entire designated cohort is measured. Without a confirmed cohort, omit the flag; no adoption or target verdict is reported.

## Counting rules

- Count outer assistant tool calls once per ID per cohort. An active day is a UTC date with an eligible batch. Count all branches present in session files, not nested checkpoints. Missing or malformed records can reduce coverage.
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
