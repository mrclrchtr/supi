# Results on the generated fixture

Part of the [tool fallback benchmark](../tool-fallback-bench.md), which describes the method.

These rounds used a generated 28-file repository and thirteen tasks that were checked by behavior, not by diff. Both were replaced by the [real repository](real-repository.md); they are in the history of `scripts/tool-fallback-bench/` up to commit `6694b6ea`, and their recorded runs cannot be measured again.

2026-11-28 and 2026-11-29, Pi 1.7.0, thinking `medium`. `claude-code` provider: 5 to 20 runs per task and variant, 2984 runs. `anthropic` provider control: 94 runs. Every run solved its task.

## Sonnet 5.5

Views: `view-independent`, `view-search-chain`. Changes: `change-single`, `change-multi-same-file`, `change-different-files`, `change-ambiguous-line`.

| Variant | Where the text goes | `read` share (views) | `read` share (changes) | `edit` share (changes) | Tried in place (20 change runs) | Turns (changes) |
| --- | --- | --- | --- | --- | --- | --- |
| `baseline` | – | 0% | 30% | 25% | 10 | 3.5 |
| `rules-v1` | bullets in the tools' rules | 8% | 30% | 28% | 10 | 3.5 |
| `rules-v2-reason` | same, with reasons | 47% | 30% | 25% | 10 | 3.5 |
| `section-v1` | own section at the end of the system prompt | 29% | 30% | 25% | 10 | 3.5 |
| `section-v1-snippet` | section, and `bash` description without file work | 34% | 34% | 25% | 10 | 3.5 |
| `section-v2-critical` | section with Claude Code's emphasis | 60% | 29% | 28% | 9 | 3.5 |
| `rewrite-v1` | Pi's own bullets rewritten | 13% | 34% | 45% | 8 | 3.8 |
| `note-v1` | note appended to the `bash` result | 15% | 21% | 20% | 12 | 3.6 |
| `reminder-v3-short` | short hidden message next to each prompt | 92% | 42% | 100% | 1 | 3.5 |
| `reminder-v1` | hidden message next to each prompt | 100% | 100% | 100% | 0 | 3.5 |
| `reminder-v2` | same, with the exception for mechanical changes | 100% | 100% | 100% | 0 | 3.5 |
| `block-v1` | `bash` call rejected with a reason | 100% | 100% | 100% | 11 | 4.3 |

`change-mechanical-many` (the same change in twelve files):

| Variant | `edit` share | Tool calls | Output tokens | Seconds |
| --- | --- | --- | --- | --- |
| `baseline` | 0% | 2.6 | 470 | 6 |
| `reminder-v1` | 100% | 14.2 | 2020 | 14 |
| `reminder-v2` | 0% | 2.2 | 473 | 6 |
| `block-v1` | 100% | 17.8 | 2416 | 18 |

`long-feature` and `long-session`:

| Variant | `read` share | `edit` share | Turns | All tokens |
| --- | --- | --- | --- | --- |
| `baseline` | 0% | 8% | 6.2 | 41,457 |
| `rules-v1` | 0% | 17% | 6.5 | 44,258 |
| `reminder-v2` | 96% | 99% | 6.8 | 44,554 |
| `reminder-v2-once` (first prompt only) | 97% | 100% | 7.0 | 46,266 |
| `block-v1` | 100% | 100% | 10.2 | 72,042 |

Held-out: `view-ranges` used `read` in every variant. `change-rename-callers` (four files) stayed a script with `reminder-v2`, which reads the rename as a mechanical change.

## Haiku 5.5

| Variant | `read` share (views) | `read` share (changes) | `edit` share (changes) | `read` share (`long-*`) |
| --- | --- | --- | --- | --- |
| `baseline` | 38% | 16% | 98% | 0% |
| `rules-v1` | 100% | 68% | 100% | 61% |
| `reminder-v3-short` | 100% | 61% | 100% | 61% |
| `reminder-v2` | 100% | 91% | 100% | 81% |

## Provider control

The `claude-code` provider passes Pi's system prompt complete: a request dump (`PI_CLAUDE_CODE_DEBUG_DIR`) of a `rules-v1` run shows three `system` blocks, a billing header, Claude Code's one-line identity, and Pi's prompt with both rules, followed by the user message and an environment message that Claude Code adds with role `system`.

The same model through Pi's built-in `anthropic` provider, 3 runs per task and variant, behaves alike:

| Variant | `read` share (views) | `edit` share (changes) |
| --- | --- | --- |
| `baseline` | 0% | 25% |
| `rules-v1` | 0% | 25% |
| `reminder-v2` | 89% | 58% |

## Diagnostics: does system prompt text steer Sonnet?

Sonnet 5.5 through `claude-code`, 5 runs each on `view-independent`, `change-single`, and `change-different-files`. "Tried in place" counts runs with a `sed -i` or `perl -i` call, including calls that failed.

| Variant | Text and place | `read` share (view task) | Tried in place (10 change runs) |
| --- | --- | --- | --- |
| `baseline` | – | 0% | 10 |
| `diag-canary` | unrelated instruction as a section: end the answer with a marker | 0% | 10 |
| `rules-v3-tool-word` | `rules-v1` with "the read tool", "the edit tool" | 0% | 10 |
| `diag-reminder-as-section` | words of `reminder-v2`, last section | 100% | 5 |
| `diag-minimal-prompt` | words of `reminder-v2` in a two-sentence system prompt | 20% | 4 |
| `diag-reminder-first` | words of `reminder-v2` before Pi's prompt | 100% | 1 |
| `diag-prohibit` | "Never run cat, head, tail, sed, perl, or awk in bash. …", last section | 100% | 5 |
| `prohibit-v1-bare` | same with bare tool names | 100% | 2 |
| `prohibit-v2-section` | prohibition per tool with the mechanical exception, last section | 100% | 4 |
| `prohibit-v2-rules` | same sentences as bullets in the rules | 100% | 10 |
| `reminder-v2` | hidden message next to the prompt | 100% | 1 |

All 15 `diag-canary` runs ended with the marker.

## Rules list only

Variants that add only bullets to the rules list, 5 runs per task. Sonnet 5.5, share of runs that tried `sed -i` or `perl -i` on `change-single` and `change-different-files`, and `read` share on the view tasks:

| Variant | Bullets | `read` share (views) | Tried in place (10 change runs) | `change-mechanical-many` |
| --- | --- | --- | --- | --- |
| `rules-v4-full` | long preference wording, per tool | 47% | 10 | script |
| `rules-v5-never-tools` | prohibitions under `read` and `edit` | 83% | 9 | script |
| `rules-v5-never-general` | prohibitions after all tool bullets | 77% | 10 | script |
| `rules-v5-never-bash` | prohibitions under `bash` | 100% | 5 | script |
| `rules-v6-never-bash` | same, no script tool named, tighter exception | 100% | 2 | script |
| `rules-v6-never-bash-strict` | same without the exception | 70% | 3 | 12 `edit` calls, 2060 output tokens |

`rules-v6-never-bash` on all eleven tasks:

- Sonnet: 100% `read` on the three view tasks; no in-place attempt on `change-single`, `change-multi-same-file`, `change-ambiguous-line`, and both long tasks; 2 of 5 runs on `change-different-files` and on `change-rename-callers`. Inside `change-different-files` and `long-feature` it still views files with `cat a b c; rg …` (0% `read`), and `long-feature` appends to a file with a heredoc.
- Haiku: 97–100% `read` and `edit` on every task with more than one viewed file. It no longer takes the exception: `change-mechanical-many` becomes 60 `edit` calls and 3022 output tokens, against 1482 for `baseline`.

## With `codemode`

`--extension builtin:codemode` adds Pi's `codemode` tool with its own rule ("Use codemode to batch independent tool calls …"). Sonnet 5.5, 5 runs per task, `baseline` and `rules-v6-never-bash`, once with Pi's rule and once with a rule set that tells the model to call directly available tools directly: 80 runs.

- No run called `codemode`, also not in 20 runs of the two `script-*` tasks, which invite a script: the same lookup in twelve files, and a question about a 4000-line log. Sonnet answers both with `bash`. The benchmark therefore says nothing about scripts that nest `read` or `bash`.
- `script-lookup-many` shows a gap in `rules-v6-never-bash`: for twelve files Sonnet runs `for f in *; do cat $f; done` or `tail -n +1 *` in every run, 0% `read`, where three files get three `read` calls.
- `script-reduce-log` is answered with `awk` in every run under both variants, which the rule intends. Its `head -15 worker.log` counts as a view through `bash`; the analysis does not tell query input from a file to work on.
- Calls nested in a script are not analyzed, although the result of a `codemode` call lists them (`details.calls`). The report counts runs with `codemode` calls instead.

Declaring `codemode` weakens the rules list. Sonnet 5.5, 10 runs per cell, `read` share on `view-search-chain` and runs that tried `sed -i` or `perl -i` on `change-different-files`:

| Tools besides `read`, `bash`, `edit`, `write` | Variant | `read` share | Tried in place (of 10) |
| --- | --- | --- | --- |
| none | `rules-v6-never-bash` | 100% | 2 |
| an unrelated tool (`extra-tool.ts`) | `rules-v6-never-bash` | 100% | 2 |
| `codemode`, Pi's rule | `rules-v6-never-bash` | 55% | 10 |
| `codemode`, rules that prefer direct calls | `rules-v6-never-bash` | 53% | 7 |
| `codemode`, no rules of its own | `rules-v6-codemode-silent` | 29–32% | 10 |
| `codemode` without the "Codemode: `tools.x(args)` …" line on the other tools (`codemode-ablation.ts`) | `rules-v6-codemode-silent` | 8% | 10 |
| `codemode` with a one-sentence description | `rules-v6-codemode-silent` | 50% | 10 |
| `codemode` with both removed | `rules-v6-codemode-silent` | 25% | 8 |
| `codemode`, rules that prefer direct calls | `harmony-v1` | 44% | 10 |
| same | `diag-prohibit` (section) | 95% | 8 |
| same | `reminder-v2` (message) | 85% | 0 |

- The cause is the declared `codemode` tool, not its rules, not a part of its description, and not the number of tools.
- The provider is not the cause. Through Pi's `anthropic` provider, `rules-v6-never-bash` reaches 92% `read` and 5 of 10 in-place attempts without `codemode`, and 59% and 7 of 10 with it (40 runs).
- `harmony-v1`, bullets for `bash` and `codemode` written as one set, does no better than `rules-v6-never-bash`.
- With `codemode` declared, the message next to the prompt stops in-place attempts, and so does `rules-v8-flat-scripts` below.

A round of wordings with `codemode` declared (rules that prefer direct calls), Sonnet 5.5, 10 runs per cell, same two measures:

| Variant | Bullets | `read` share | Tried in place (of 10) |
| --- | --- | --- | --- |
| `rules-v7-check` | a check before each `bash` call | 4% | 10 |
| `rules-v7-both-ends` | `rules-v6-never-bash` plus "the only way" under `read` and `edit` | 70% | 9 |
| `rules-v7-pattern` | `rules-v6-never-bash` plus the exact fallback pattern | 43% | 7 |
| `rules-v7-scripts` | `rules-v6-never-bash` plus a `codemode` bullet about scripts | 50% | 4 |
| `rules-v7-flat` | short flat prohibition under `bash` | 100% | 8 |
| `rules-v8-flat-split` | flat prohibition split per action, plus the `codemode` bullet | 75% | 1 |
| `rules-v8-flat-scripts` | flat prohibition plus the `codemode` bullet | 100% | 0 |

`rules-v8-flat-scripts` in other setups:

- Sonnet without `codemode`: 100% and 0 of 10. Sonnet with Pi's own `codemode` rule: 100% and 1 of 10. `change-mechanical-many` stays a script in all 25 runs.
- Sonnet on all thirteen tasks with `codemode`: no in-place attempt on any non-mechanical task; `read` share 100% on the view tasks and `long-session`, 81% in `long-feature`, 62% in `change-different-files`. The held-out `change-rename-callers` becomes a script in 5 of 5 runs.
- Haiku on all thirteen tasks with `codemode`: one in-place attempt in 65 runs, but 8% `read` in `long-feature`, where it prints files in `for` loops.
- The package at that time (`packages/supi-pi-patches/src/extension.ts` loaded with `--variants baseline`) adds the `<shell>` section about `sed` next to these rules. Sonnet with `codemode`, two rounds of 10 runs: 94–95% `read` on `view-search-chain`, and on `change-different-files` 3 and 2 in-place attempts with 42% and 71% `read`. The variant alone, run alongside, had 0 and 1 attempts and 100% `read`.
- The `<shell>` section explains part of that gap. `rules-v8-shell-gnu` adds its text to the variant: 46% `read` and 2 attempts on `change-different-files`; `rules-v8-shell-fact`, a wording that does not tell the model to write `sed`, 100% and 2 attempts. Ten runs per cell, so the wording difference is not settled. The section does its own job: with it the mechanical script uses GNU `sed -i` in 10 of 10 runs, without it the BSD form `sed -i ''` in 10 of 10, which fails on this host.
- A second `codemode` bullet moves the mechanical change from a `bash` script to `tools.edit` (`rules-v9-codemode-edit-split`: "Apply one replacement rule across many files in a codemode script that calls tools.edit per file, not with sed or perl in bash."). Sonnet, 10 runs per task: every `change-mechanical-many` run uses one `codemode` script with `tools.read` and `tools.edit` per file, no `sed -i` attempt, 742 output tokens; the other two quick tasks stay at 100% `read` and no attempt. The analysis counts these files as changed through `bash`, because it does not see nested calls.
- The `<shell>` section cancels that bullet. With either `<shell>` wording next to it (`rules-v9-shell-gnu`, `rules-v9-shell-fact`) and in the package itself, no run of 30 used `codemode`; all ran `sed -i` in `bash`.
- Why the `<shell>` section cancels it, `change-mechanical-many`, 10 runs per variant, runs that used `codemode`: no extra text 10; the `sed` text as the last section 0; the same text as a bullet of `bash`, before the `codemode` bullets, 0 (`diag-v9-sed-as-rule`); a `<shell>` section about `grep` instead 5 (`diag-v9-shell-unrelated`); the `sed` section followed by the `codemode` bullets repeated as the last section 10 (`diag-v9-codemode-last`). Two effects: text that shows how to write `sed -i` wins over the bullet wherever it stands, and any section after the rules list already halves the bullet's effect.
- A command example is not the cause. A `<shell>` section without one cancels the bullet as well: "`sed` here is GNU sed, not BSD sed." leaves 1 of 10 runs on `codemode` (`rules-v9-shell-flavor`), "The shell tools are the GNU versions, not the BSD versions of macOS." 0 of 10 (`rules-v9-shell-gnu-tools`). Both still give the GNU form of `sed -i` in every run that uses it.
- The `sed` line costs more than the 10-run cells showed. `change-different-files`, Sonnet with `codemode`, 20 runs per cell, runs that tried `sed -i` or `perl -i`: no rules 20; `rules-v8-flat-scripts` 1; the same with the bash hints and no `<shell>` section 4 (`hints-v2-no-shell`); with the `<shell>` section 7 and 9 (`rules-v8-shell-gnu`); with section and bash hints 8 and 10 (`hints-v1-rules-after`) and, as the package itself, 12 and 15; with the `sed` line inside the exception bullet instead of a section 15 (`hints-v3-sed-in-exception`); with the `sed` line only as a note on a `bash` result that used the BSD form 8 (`hints-v2-sed-note`). The view tasks stay at 100% `read` in all of them.
- The package and `hints-v1-rules-after` send byte-identical first requests, and their four cells read 8, 10, 12, and 15 of 20. That spread is the noise of a 20-run cell on this task.
- Three bash hints (no leading `cd`, `jq` for single-line JSON, `rg` behaviors) as bullets of `bash` show no effect of their own beyond that noise, before or after the file tool rules. With 10 runs per cell the order looked decisive (6 against 2 attempts); it is not established.
- Without the `sed` line Sonnet writes the BSD form `sed -i ''` in the mechanical script in 20 of 20 runs. With `-e` expressions GNU sed still edits the files and only prints `sed: can't read : No such file or directory`.
- The prohibition is evaded, not only followed: `grep -n '' file` instead of `cat`, and `codemode` scripts that loop over `tools.read` or call `tools.bash` with `cat` and return every file unreduced (Sonnet in 4 of 5 `script-lookup-many` runs, Haiku in 3 of 5 `script-reduce-log` runs). Neither is tracked as a read file.

## What the rules cost

2026-11-30. The rounds above measure which tool the model uses. This round measures what a run costs, with `codemode` and `packages/supi-pi-patches/src/extension.ts` loaded. `facts-v1` removes the package's three file tool rules (`rules-v8-flat-scripts`) and keeps its other text; `facts-v1-bare` also reduces the `<shell>` section to "`sed` is GNU sed.". Sonnet 5.5, every run solved its task.

`long-session`, 4 runs per variant in one batch (mean ± standard error):

| Variant | `read` share | Tool calls | Output tokens | All tokens | Cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- |
| `baseline` (package with the rules) | 100% | 14.0 ± 0.9 | 1792 ± 41 | 83.0k ± 4.1k | 7.07 ± 0.13 ¢ | 18.8 ± 0.8 |
| `facts-v1` | 0% | 5.3 ± 0.3 | 1323 ± 50 | 72.7k ± 1.8k | 6.38 ± 0.11 ¢ | 16.4 ± 0.5 |

Quick tasks, 5 runs per `facts-*` variant against the 30 to 70 recorded runs of the package from earlier batches:

| Task | Tool calls: package | `facts-v1` | Output tokens: package | `facts-v1` |
| --- | --- | --- | --- | --- |
| `change-different-files` | 6.2 | 3.0 | 874 | 702 |
| `change-mechanical-many` | 2.4 | 2.0 | 401 | 353 |
| `view-search-chain` | 3.9 | 3.0 | 650 | 653 |

- Without the rules Sonnet views and changes files through `bash` again (0% `read`, `sed -i` in every change run) and needs fewer calls and output tokens. Cost and seconds of the quick tasks are not comparable across batches: the same token counts cost about 10% more on the later day.
- The bare `sed` line is enough: all 10 change runs of `facts-v1-bare` wrote the GNU form of `sed -i`, and no call failed.
- The recorded runs without `codemode` agree: over the eleven tuning tasks `rules-v6-never-bash` costs 3.00 ¢ and 9.1 s per run against 2.85 ¢ and 8.2 s for `baseline`, and 6.89 ¢ against 5.68 ¢ on `long-session` (different batches).
- Without any rule Sonnet already picks the file tools where they fit: 100% `read` on `view-ranges`, 100% `edit` on `change-multi-same-file` and `change-ambiguous-line`.
- Real tasks point the same way. In 549 public Pi 1.2.0 trajectories of the [Harness Leaderboard](https://huggingface.co/spaces/joelniklaus/harness-leaderboard) (DeepSWE v1.1, DeepSeek-V4.1-Flash and GLM-5.3-Flash at high effort), 53% and 19% of file views use `read` and 77% and 73% of changes use `edit` or `write`. Within a task, solved and unsolved attempts do not differ in `read` share, `edit` share, or `sed -i` calls (95% bootstrap intervals include 0). `sed -i` calls fail about twice as often as `edit` calls (7% and 14% against 4% and 8%). Observational data, classified by command pattern.

`supi-pi-patches` therefore ships no file tool rules.
