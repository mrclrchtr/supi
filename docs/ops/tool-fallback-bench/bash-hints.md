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

## Independent commands in one call

2026-12-03, Pi 1.8.0, Sonnet 5.5 through `claude-code`, thinking `medium`, with `codemode`. `facts-independent` asks for three unrelated facts, each one short command: the version in `package.json`, the number of locale files, and the lines of one file. Four batches with `package` as the control in each: 68 runs, 0.98 $. A run counts as combining when a `bash` call lists two or more commands (`countListedCommands` in `analyze.mjs`), not counting `cd`, `echo`, and loop syntax.

| Variant | What it changes | Runs | Runs that combine | Tool calls | Cost − `package` |
| --- | --- | --- | --- | --- | --- |
| `package` | Pi's codemode rule | 26 | 26 | 1.0 | |
| `package-codemode-rule-independent-v1` | codemode rule that asks for separate calls | 8 | 8 | 1.1 | +0.05 ± 0.02 ¢ |
| `package-bash-rule-independent-v1` | one `bash` rule: "Run independent commands as separate bash calls …" | 8 | 8 | 1.0 | +0.04 ± 0.02 ¢ |
| `package-bash-rules-independent-v2` | three `bash` rules with "Never join independent commands with `;` …", and a codemode rule in place of Pi's | 8 | 8 | 1.8 | +0.17 ± 0.02 ¢ |
| `package-bash-snippet-independent-v1` | `bash`'s line in the tools section | 6 | 6 | 2.2 | +0.19 ± 0.03 ¢ |
| `package-bash-note-independent-v1` | a note on the result of a combining call | 6 | 6 | 1.0 | +0.03 ± 0.02 ¢ |
| `package-bash-block-independent-v1` | a combining call is blocked with a reason | 6 | 6 | 4.0 | +0.30 ± 0.01 ¢ |

- Every run of every variant starts with one call such as `jq -r .version package.json; ls locales | wc -l; wc -l lib/yargs-factory.ts`, and every run is solved.
- No prompt text moves that first call: not a recommendation, not a prohibition, and not `bash`'s line in the tools section. With the three rules, 1 of 8 runs sends three calls, and one of those still joins two commands. The rules and the tools line add calls instead: 4 of 8 and 5 of 6 runs follow the combined call with a second one that checks the result.
- Blocking works: after the blocked call, 6 of 6 runs send three `bash` calls in one turn. It costs one failed call and one turn per run. One run then joins two commands with `&&`.
- The note cannot be judged on this task, which has one `bash` call per run. Whether a note or one blocked call changes the later calls of a session is not measured.
- Session logs show the habit is the normal case: in 453 sessions over 14 days, 68% of 28,730 `bash` calls list two or more commands (Opus 5.5: 67%, Fable 5.2: 74%). Of 240 sampled calls that join with `;` or a newline, a classifier puts 56% at independent lookups, 35% at commands that need an earlier one (`cd`, a variable, a change), and 8% at a change with unrelated lookups; a quarter of those answers have low confidence. A check that blocks every `;` would therefore block legitimate calls. These numbers come from a one-off script, not from a report script in `scripts/`.
- Nothing ships for this. The combined call lost nothing on this task, and no session was found where it did.
