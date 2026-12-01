# Results on the bash hints

Part of the [tool fallback benchmark](../tool-fallback-bench.md), which describes the method.

2026-11-30, Pi 1.7.0, Sonnet 5.5 through `claude-code`, thinking `medium`, without `codemode`. `package` against `package-no-bash-hints`, 12 runs per variant and task in one batch: 48 runs, 0.62 $. `habit-hidden-search` asks which files mention a name that one visible file and two files in hidden directories use (`habit-materials.mjs`); `reduce-single-line-json` asks about a 90 kB JSON export on one line.

| Task | Hints | Solved | Failed calls | Result chars | Tool calls | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| `habit-hidden-search` | with | 12/12 | 0 | 94 | 1.0 | 1.09 ¢ |
| `habit-hidden-search` | without | 12/12 | 0 | 154 | 1.0 | 1.11 ¢ |
| `reduce-single-line-json` | with | 12/12 | 0 | 968 | 2.0 | 1.46 ¢ |
| `reduce-single-line-json` | without | 12/12 | 0 | 1,819 | 2.0 | 1.49 ¢ |

- The hints change how the commands look and not what a run costs or finds: −0.03 ± 0.02 ¢ over 24 pairs, the same number of calls, no failed call on either side.
- Without the hints every run still finds the hidden files (8 of 12 start with `rg --hidden`, the others search again or list the directories) and every run reads the JSON with `jq`.
- With the hints all 12 searches end in `|| true`, and a leading `cd` appears in 2 of 36 commands against 18 of 36.
- Session logs agree for the `rg` exit code (no change in failed searches) and for `cd` (34 % to 0.1 % of commands, a harmless habit).

One hint each, the same two tasks, 12 runs per variant and task: Sonnet 5.5 with thinking `medium` (120 runs, 1.57 $) and Haiku 5.5 with thinking `max` (120 runs, 0.10 $ as reported; an earlier Haiku batch of `package` against `package-no-bash-hints` adds 48 runs). Differences to `package-no-bash-hints` over 24 pairs:

| Model | Hint | Output tokens | Tool calls | Leading `cd`, commands | First search with `--hidden` | `jq`, commands on the JSON task |
| --- | --- | --- | --- | --- | --- | --- |
| Sonnet 5.5 | none | | | 20 of 36 | 7 of 12 | 24 of 24 |
| Sonnet 5.5 | `cd` | −30 ± 14 | 0.0 ± 0.0 | 0 of 36 | 8 of 12 | 23 of 24 |
| Sonnet 5.5 | `jq` | −15 ± 14 | 0.0 ± 0.0 | 24 of 36 | 9 of 12 | 24 of 24 |
| Sonnet 5.5 | `rg` | −28 ± 12 | 0.0 ± 0.0 | 12 of 36 | 12 of 12 | 22 of 24 |
| Sonnet 5.5 | all | −31 ± 14 | 0.0 ± 0.0 | 0 of 37 | 12 of 12 | 24 of 24 |
| Haiku 5.5 | none | | | 34 of 38 | 2 of 12 | 12 of 24 |
| Haiku 5.5 | `cd` | +8 ± 40 | +0.3 ± 0.2 | 8 of 44 | 10 of 12 | 19 of 27 |
| Haiku 5.5 | `jq` | −46 ± 36 | −0.2 ± 0.1 | 32 of 38 | 6 of 12 | 24 of 24 |
| Haiku 5.5 | `rg` | +57 ± 38 | +0.3 ± 0.1 | 29 of 43 | 12 of 12 | 20 of 25 |
| Haiku 5.5 | all | −9 ± 40 | +0.2 ± 0.1 | 9 of 46 | 12 of 12 | 27 of 27 |

- The `--hidden` part of the `rg` hint prevents a rare wrong answer. Over all batches 3 of 96 runs without the `rg` hint search with plain `rg` and answer that only the visible file mentions the name (2 of 48 for Sonnet, 1 of 48 for Haiku); 0 of 96 runs with the hint do. Without the hint Haiku mostly finds the hidden files with `grep -r`.
- The `cd` hint removes the leading `cd` for both models. Haiku writes the absolute path of the working directory in it; Sonnet saves about 30 output tokens per run on these two short tasks.
- The `jq` hint moves Haiku from `python3` to `jq` on the JSON task and changes nothing for Sonnet, which uses `jq` anyway; with it Sonnet's results are 523 ± 118 characters shorter (−0.07 ± 0.02 ¢).
- The `rg` hint costs Haiku 0.3 calls: its searches end in `|| true` and a second search follows more often. The exit code, `-h` and `-I` parts show no benefit in these runs or in the session logs.
- No hint changes the number of solved tasks beyond the three wrong answers above, and no variant differs from another by more than 0.1 ¢ per run.
- The `rg` hint cut to "`rg` skips hidden files and directories; add `--hidden` to search them." (`package-rg-hidden-v1`) keeps the benefit: against `package` on `habit-hidden-search`, 24 runs per variant and model (0.57 $), every first search of both variants uses `--hidden` and every run is solved. Haiku needs 0.5 ± 0.1 fewer calls and 135 ± 24 fewer output tokens; Sonnet writes 40 ± 19 more output tokens (+0.03 ± 0.03 ¢). The package ships this hint since 2026-11-30.
