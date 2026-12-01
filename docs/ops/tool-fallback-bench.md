# Tool fallback benchmark

`scripts/tool-fallback-bench/` measures, per prompt variant, whether a run solved its task and what it cost, and whether the agent viewed and changed files with Pi's `read`, `edit`, and `write` or through `bash`. It complements session-log measurements ([#705](https://github.com/mrclrchtr/supi/issues/705)): the benchmark isolates one variable in short tasks, session logs show the effect in real work.

```bash
node scripts/tool-fallback-bench/run.mjs --model claude-code/claude-sonnet-5-5 \
  --extension ~/path/to/provider-package --variants baseline,rules-v8-flat-scripts --out /tmp/tfb
node scripts/tool-fallback-bench/run.mjs --report /tmp/tfb --tasks change-escaped-block
```

## Method

- The fixture is a public repository at a pinned commit (`fixture.mjs`: `yargs/yargs`, 171 files, the largest source file 2444 lines). It is fetched once into a cache; each run gets a fresh copy with a one-commit history, so the agent finds no later commit to read a solution from. A public repository keeps the fixture free of this repository's own texts about tool choice.
- The run directory has an opaque name. The agent sees its working directory, and a name such as `truncate-v1/reduce-long-lines` changes its behavior (see Results on output size).
- A task can load extensions and set environment variables of its own. The `tracker-*` tasks load two tracker tools with generated data (`tracker-data.mjs`).
- Each run starts `pi -p` in that copy with no discovered extensions, context files, skills, or MCP servers. `--extension` adds what the model needs, such as a provider package. Global Pi settings still apply.
- A variant (`variants.mjs`) changes one thing through `variant-extension.ts`: per-tool rules, a prompt section, the rendered rules, a hidden message next to the prompt, a note on `bash` results, or a blocked `bash` call. A variant can also load an extension of this repository, such as `package` for `supi-pi-patches`. A variant is frozen once results refer to it.
- Tasks (`tasks.mjs`) are short user requests that never name a tool, with one decision each. Their shapes follow what 78 sessions showed to be common ([#711](https://github.com/mrclrchtr/supi/issues/711)): a multi-line block with characters that need escaping (`change-escaped-block`), several different replacements next to places that look alike (`change-distinct-lookalike`), the same replacement in 31 files, where a script is the right tool (`change-mechanical-many`), one place in a large file (`lookup-large-file`), and three small files (`view-small-files`).
- `--tasks quick`, the default, runs the three change tasks: 9 runs per variant with `--repeat 3`. Confirm a result with `--tasks all`.
- `--tasks reduce` runs three view tasks whose naive view floods the context. The fixture has no such files, so a task's `setup` generates them (`reduce-materials.mjs`, seeded) and adds them to the base commit: a vendored file that turns out to be a bundle with three lines of 44 kB (`reduce-long-lines`), a 90 kB JSON export on one line (`reduce-single-line-json`), and a 4000-test log (`reduce-log`). The first two shapes come from session logs: among the largest `bash` results of 82 sessions, several are `rg -n … | head` in bundled code, where `head` limits lines and one line has tens of kilobytes.
- A task is solved when the run changed exactly what the task's reference solution changes (`outcome.mjs`): the same files with the same content, compared against the fixture's commit, never by the tools used. A replacement that matched too much, too little, or nothing fails. A view task must change nothing, and its answer must name the expected facts. Files the agent leaves behind, such as a helper script, are counted and do not fail the task.
- Analysis (`analyze.mjs`) is deterministic. Viewed files: `read` calls against files that viewer commands (`cat`, `head`, `tail`, `sed -n`, …) print in `bash`, following `cd`, globs, and `for` loops. A changed file counts for `edit`/`write` when a successful call targeted it, otherwise for `bash`. Searches (`rg`, `grep`) are not views. Failed calls include a `bash` call that exits non-zero, such as a search without a match. `--report` measures recorded runs again, so analysis fixes apply to old runs.
- Result chars are the characters of text that all tool results of a run put into the context; the largest result is reported next to them. They show a flooded context directly, where tokens and cost mix it with caching.
- The report (`report.mjs`) has two tables: the measures per variant and task, with a 95% Wilson interval for the solved share, and the differences of each variant to the `--control` variant (default `baseline`) as mean ± standard error. Differences are paired by task, batch, and repetition, because cost and seconds are not comparable across batches.
- A task can score its answer against a reference instead of accepting or rejecting it (`score` and `minF1` in `tasks.mjs`), as the `tracker-classify-*` and `file-classify-*` tasks do. The report then adds a third table per task and variant: the runs whose script calls a classifier (`models.classify`), the runs that start with a script, precision, recall, F1 with its range, and the paired F1 difference to the control. The score takes the last line of the answer that names an item, so a remark with one item after the list lowers it.

## Results on a real repository

2026-11-30, Pi 1.7.0, Sonnet 5.5 through `claude-code`, thinking `medium`, with `codemode`. Fixture `yargs/yargs@9588a764`, quick tasks, 3 runs per task and variant in one batch: 27 runs, 0.74 $ in total.

| Variant | Solved (95% interval) | Failed calls | Tool calls | Output tokens | Cost | Seconds | `edit` share | Runs that tried `sed -i`/`perl -i` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` | 9/9 (70–100%) | 0.1 | 3.1 | 725 | 2.74 ¢ | 9.9 | 0% | 5 |
| `package` (`supi-pi-patches` as shipped) | 9/9 (70–100%) | 0.2 | 2.8 | 610 | 2.76 ¢ | 8.6 | 0% | 8 |
| `rules-v8-flat-scripts` | 9/9 (70–100%) | 0.1 | 4.6 | 838 | 2.74 ¢ | 10.7 | 9% | 3 |

Differences to `baseline`, mean ± standard error over 9 pairs:

| Variant | Solved, points | Failed calls | Tool calls | Output tokens | All tokens | Cost ¢ | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `package` | 0 ± 0 | +0.1 ± 0.2 | −0.3 ± 0.3 | −115 ± 43 | +766 ± 1117 | +0.03 ± 0.13 | −1.3 ± 0.6 |
| `rules-v8-flat-scripts` | 0 ± 0 | 0.0 ± 0.2 | +1.4 ± 0.4 | +112 ± 68 | +1954 ± 2441 | 0.00 ± 0.18 | +0.8 ± 0.9 |

- Every run produced exactly the reference change, with and without rules, also the block with `/`, `&`, quotes, and backslashes and the replacement next to places that look alike. Without rules Sonnet changed every file through `bash`.
- The rules move the two non-mechanical tasks to `edit` (9 of 9 files) and cost 1.4 tool calls per run. Cost and seconds do not differ beyond their error.
- The mechanical change stays a script under all three variants (93 of 93 files through `bash`).
- With 9 of 9 solved in each variant, the interval still reaches down to 70%: this run cannot show a difference in results smaller than that.
- A pilot run failed `change-distinct-lookalike` because the prompt said "indented by 4" and the run padded both sides. The prompt now names the left padding; three further runs solved it. The check found the difference; the cause was the prompt, not the tool.

## Results on output size

2026-11-30, Pi 1.7.0, Sonnet 5.5 through `claude-code`, thinking `medium`. Task `reduce-long-lines`, 10 runs per variant in one batch per setup, run directories with opaque names: 70 runs, 5.46 $. `truncate-v1` (`output-variants.mjs`) cuts every line of a `bash` result at 2000 characters and appends a note; the `package-*` variants (`package-variants.mjs`) are the package with parts removed or with that limit.

A run is flooded when one result has more than 20,000 characters; a flooded result is one 44 kB line, the part Pi keeps of 131 kB:

| `codemode` | Variant | Solved | Flooded runs | Result chars | Tool calls | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| absent | `baseline` | 8/10 | 10 | 46,136 | 4.6 | 11.49 ¢ |
| absent | `package` | 9/10 | 10 | 46,217 | 4.1 | 11.35 ¢ |
| absent | `truncate-v1` | 10/10 | 0 | 5,080 | 4.4 | 2.86 ¢ |
| absent | `package-truncate-v1` | 10/10 | 0 | 4,317 | 4.5 | 2.75 ¢ |
| declared | `package` | 9/10 | 10 | 46,186 | 4.5 | 11.96 ¢ |
| declared | `package-no-codemode-guidance` | 9/10 | 10 | 45,886 | 4.0 | 11.34 ¢ |
| declared | `package-no-codemode-guidance-truncate-v1` | 10/10 | 0 | 4,217 | 4.4 | 2.86 ¢ |

- No prompt text prevents the flood. All 40 runs without the line limit take a 44 kB line into the context on their first search, `rg -n "wrap|width" vendor | head -40` or alike: with and without the package, its bash hints, and its codemode guidance. Pi's `bash` keeps the last 2000 lines or 50 kB and has no limit per line; Pi's `grep` tool cuts lines at 500 characters.
- The line limit prevents it: 0 of 30 runs flooded, 30 of 30 solved against 35 of 40 without it, and a quarter of the cost (−8.63 ± 0.26 ¢ against `baseline` over 10 pairs). Tool calls, output tokens, and seconds do not differ beyond their error. The note fired in every run with the limit; the model then prints parts of the line with `rg -o` or `cut -c`.
- The package does not differ from `baseline` here (+81 ± 426 result chars, −0.14 ± 0.22 ¢).
- The package ships the limit since 2026-11-30 (`long-lines.ts`), for direct `bash` calls only; a cut line with its marker fits the 2000 characters. `package` then gives 8 of 8 solved, no flooded run, 4,095 result characters, 2.80 ¢ (8 runs, 0.22 $). A probe run confirms that `tools.bash` in a codemode script still returns the full line. From that date every `package-*` variant carries the limit.
- Earlier rounds of this task, more than 200 runs, are withdrawn. Their run directories were named after variant and task (`…/truncate-v1/reduce-long-lines/…`), and the agent sees its working directory: in those rounds most runs limited line lengths before any result showed a long line, and variants differed (0 of 36 runs flooded with the package's codemode guidance, 15 of 23 without it). With opaque directories every run without the line limit is flooded.
- On `reduce-single-line-json` and `reduce-log`, 3 runs per variant with `codemode` and with named directories, every run was solved and no result exceeded 3,115 characters. Not measured again.

## Results on the bash hints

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

## Results on codemode

2026-11-30, Pi 1.7.0, Sonnet 5.5 through `claude-code`, thinking `medium`, opaque run directories. Task `tracker-filter-details`: two tools of an issue tracker (`tracker-tools.ts`) stand for tools that `bash` cannot replace, such as those of an MCP server, and the question needs the detail of 82 issues. 8 runs per variant, 32 runs, 3.03 $. Every run of this section solved the task.

| `codemode` | Variant | Runs with `codemode` | Tool calls | Result chars | Output tokens | Cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| absent | `baseline` | – | 83.1 | 126,778 | 4409 | 25.69 ¢ | 27.9 |
| declared | `baseline` (Pi's rule) | 8 | 2.4 | 14,455 | 589 | 3.79 ¢ | 9.4 |
| declared | `package` | 8 | 1.8 | 28,552 | 572 | 6.08 ¢ | 8.2 |
| declared | `codemode-forced-v1` (the user asks for scripts) | 8 | 1.3 | 5,588 | 460 | 2.28 ¢ | 6.6 |

- Sonnet uses `codemode` without help where it pays: every run with Pi's own rule writes a script that gets all issues and filters them, at a seventh of the cost and a third of the time of 83 direct calls. The earlier rounds saw no `codemode` call because `bash` covers their tasks in one command.
- The package's codemode guidance costs more than Pi's rule: +2.29 ± 0.55 ¢ and +14,097 ± 3779 result chars over 8 pairs. Its scripts return more: issues that match either condition, with 400 to 500 characters of each body, where the scripts under Pi's rule return issues that match both, with shorter excerpts. The guidance asks for evidence and excerpts with references.
- Scripts can save more: when the user asks for scripts, the run costs 2.28 ¢ (−1.50 ± 0.41 ¢ against Pi's rule). Under Pi's rule the model first calls `issue_list` directly, 9573 characters it then fetches again in the script.
- A rule for that first direct call is a lead, not a result. `codemode-one-script-v1` adds "When a task needs the same tool many times, make every call, also the first, in one codemode script and return only what answers the question." to Pi's rule: 3.84 ¢ against 4.77 ¢ for `baseline` and 3.38 ¢ for `codemode-forced-v1` in one later batch of 8 runs each (−0.93 ± 0.72 ¢ and −1.39 ± 0.90 ¢).
- Other wordings for that moment cost more than Pi's rule alone, 12 runs per variant against `baseline` of the same batch: "Start with a codemode script when a task needs one tool many times: …" (`codemode-one-script-v2`) +1.53 ± 0.82 ¢; "A task that needs one tool many times belongs in a single codemode script from its first call; return only the answer." (`v3`) +2.24 ± 0.55 ¢; "A codemode script that makes all calls of a task … is cheaper than calling a tool many times: results you do not return cost nothing." (`v4`) +1.97 ± 0.57 ¢; "Tool results inside a codemode script cost nothing until you return them, so …" (`v5`) +1.13 ± 0.49 ¢. Their scripts return 8,000 to 14,000 characters more. `codemode-one-script-v1` in a second batch of 12: −0.81 ± 0.64 ¢.
- A rule that moves the first call into the script is not enough; the script must also filter. Two batches, 16 runs per variant against `baseline` of the same batch (6.13 $):

| Variant | Text added | First call is a script | Runs with one call | Cost | Difference |
| --- | --- | --- | --- | --- | --- |
| `codemode-one-script-v6` | "If you plan to use codemode for a task, start with it and make no direct calls first: a script cannot see the results of direct calls, and they fill your context." as a rule | 10 of 16 | 0 | 6.07 ¢ | +1.52 ± 0.61 ¢ |
| `codemode-one-script-v6-snippet` | the same on codemode's line in the tools section | 15 of 16 | 1 | 6.54 ¢ | +1.99 ± 0.51 ¢ |
| `codemode-one-script-v7` | v6 plus "So does what a script returns: filter in the script and return only what answers the question." as a rule | 11 of 16 | 4 | 5.36 ¢ | +0.36 ± 0.62 ¢ |
| `codemode-one-script-v7-snippet` | the same in the tools section | 14 of 16 | 8 | 3.84 ¢ | −1.16 ± 0.82 ¢ |
| `codemode-forced-v1` | the user asks for scripts | 16 of 16 | 14 | 2.31 ¢ | −2.69 ± 0.72 ¢ |
| `baseline` | | 1 and 2 of 16 | 0 | 5.00 ¢, 4.55 ¢ | |

- Why v6 costs more: a first script written without having seen the data returns all 76 issues with their bodies (40,000 characters) and a second script filters; the direct list call it replaces returns 9,600 characters. The runs are bimodal: about 1.8 ¢ when the first script filters, about 7.2 ¢ when it returns everything. With v7 in the tools section half of the runs filter at once.
- Most runs need two scripts, because the first does not know where version and shell stand in an issue. The first script decides the cost: it returns from 88 to 40,271 characters.

Which part of the package costs more, same task with `codemode` declared, two further batches of 8 runs per variant (88 runs, 4.71 $). Cost is the mean over all runs of a variant; the difference is paired with the `baseline` runs of the same batch:

| Variant | Codemode rules in the prompt | Runs | Result chars | Cost | Cost − `baseline` |
| --- | --- | --- | --- | --- | --- |
| `baseline` | Pi's rule | 24 | 15,765 | 3.86 ¢ | – |
| `package-no-codemode-guidance` | Pi's rule (with bash hints and `sed` line) | 8 | 14,766 | 3.89 ¢ | −0.17 ± 0.44 ¢ |
| `package` | the four rules, Jev rule and reference | 24 | 30,266 | 6.32 ¢ | +2.88 ± 0.56, +2.29 ± 0.55, +2.21 ± 0.63 ¢ |
| `package-no-jev` | the four rules | 8 | 30,069 | 5.98 ¢ | +2.26 ± 0.76 ¢ |
| `package-pi-codemode-rule-jev` | Pi's rule, Jev rule and reference | 8 | 27,164 | 5.88 ¢ | +1.82 ± 0.66 ¢ |
| `package-only-codemode-rule-1` | the first rule | 8 | 23,637 | 5.05 ¢ | +1.33 ± 0.73 ¢ |
| `package-no-codemode-rule-1` | all but the first | 8 | 25,045 | 5.64 ¢ | +1.92 ± 0.69 ¢ |
| `package-no-codemode-rule-2` | all but the second | 8 | 25,107 | 5.83 ¢ | +2.11 ± 0.81 ¢ |
| `package-no-codemode-rule-4` | all but the fourth | 8 | 28,238 | 5.88 ¢ | +2.16 ± 0.87 ¢ |

- The cost comes from the codemode text, not from the bash hints or the `sed` line: the package with Pi's rule in place of its own does not differ from `baseline`.
- No single rule carries it. Every variant with any of the package's codemode text costs 1.3 to 2.9 ¢ more than Pi's rule, also the first rule alone and the Jev rule and reference alone. The variants do not differ from each other beyond their error.
- No run called `models.classify`; the task is an exact match, which the Jev rule excludes. The Jev text still makes the scripts return more.

`supi-pi-patches` therefore no longer replaces Pi's `codemode` rule. In the tables of this document, `package` and its ablations mean the package with its four codemode rules, as it was when they were measured.

### The Jev rule

Same date and setup. `tracker-classify-kind` asks which open issues are about the documentation; the tracker's second data set has 78 open issues of four kinds whose wording shares its keywords (a defect report says "I followed the documentation", a documentation issue says "throws"). 8 runs per variant. `tracker-classify-kind-large` asks the same over 392 open issues, 6 runs per variant. 46 runs, 3.43 $. Cost includes the `models.classify` calls, which a `codemode` result reports itself. F1 compares the numbers on the answer's last line with the generated kinds.

| Task | Variant | Runs that call Jev | F1 | Result chars | Cost | Of it Jev | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 78 issues | `baseline` (Pi's rule) | 0 of 8 | 1.00 | 25,365 | 6.08 ¢ | – | 12.6 |
| 78 issues | `package-no-jev` | 0 of 8 | 1.00 | 25,293 | 6.23 ¢ | – | 11.9 |
| 78 issues | `package-pi-codemode-rule-jev` | 8 of 8 | 1.00 | 16,657 | 5.77 ¢ | 0.15 ¢ | 22.1 |
| 78 issues | `package` | 8 of 8 | 1.00 | 18,911 | 6.31 ¢ | 0.15 ¢ | 21.6 |
| 392 issues | `baseline` | 0 of 6 | 1.00 | 47,097 | 10.56 ¢ | – | 18.9 |
| 392 issues | `package-pi-codemode-rule-jev` | 6 of 6 | 1.00 | 47,296 | 12.34 ¢ | 0.79 ¢ | 56.1 |

- The rule decides whether Jev is used: every run with the Jev rule and reference calls `models.classify`, and no run without them does. Without the rule Sonnet returns the issue texts from a script and judges them itself.
- Jev's answers are right here: every run names exactly the documentation issues. The runs read the low-confidence answers themselves, as the reference says.
- At 78 issues Jev saves no cost (−0.31 ± 0.51 ¢ and +0.23 ± 0.30 ¢ against `baseline`) and takes 9 seconds longer; the classifier itself costs 0.15 ¢.
- The large task does not show what Jev is for. Its texts come from 17 templates, so the runs without Jev group the issues by text and match the groups with a regular expression: cheaper (−1.78 ± 0.61 ¢) and 37 seconds faster than classifying each issue. Issues written by people do not group. A fair test needs texts that are all different.

Real issues, same date, after the package dropped its four codemode rules, so `package` is Pi's rule with the Jev rule and reference. `tracker-classify-real` asks which of 150 issues of `mrclrchtr/supi` report a bug; the tracker's third data set holds their titles and bodies (`data/supi-issues.jsonl`, 380 kB of text, all different) and takes the labels `bug` (32) and `enhancement` (118) as reference. The labels were set during triage and are noisy, so F1 compares methods and has no perfect score. 8 runs per variant, 18 runs, 1.00 $.

| Variant | Runs that call Jev | Runs that read only the titles | Precision | Recall | F1 (range) | Cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` (Pi's rule) | 0 of 8 | 4 | 0.77 | 0.63 | 0.69 (0.67–0.75) | 5.80 ¢ | 13.3 |
| `package` (Pi's rule, Jev rule and reference) | 0 of 8 | 6 | 0.74 | 0.63 | 0.68 (0.66–0.73) | 5.29 ¢ | 11.1 |

- On real issues the Jev rule changes nothing: no run calls `models.classify`. The titles say enough for an answer, so the runs judge the 150 titles from `issue_list` themselves; the others read the body of 15 to 20 doubtful issues as well.
- Jev on the bodies would have been better and cheap. Called directly, outside a run, with one question per issue: F1 0.72 from the titles and 0.76 from title and 2500 characters of body (0.80 with a threshold of 0.7), 0.75 ¢ for 300 calls. The rule does not lead the model there.
- The synthetic tasks triggered the rule because their titles say nothing about the kind of an issue.
- Dropping the four codemode rules is not the reason. `package-codemode-rules-v1`, the package with those rules back in place of Pi's rule, in one batch with `package`, 8 runs each (1.01 $): no run calls Jev in either, F1 0.72 in both, and cost does not differ (+0.28 ± 0.68 ¢).
- Why the rule does not fire: the runs call `issue_list` directly, and with 150 titles in the context they judge them without a script. Their reasoning says so ("I'm going through the titles since there are too many bodies to read") and names Jev in none of 24 runs. The rule speaks of the moment "you are about to write a regex or keyword heuristic"; that moment does not come.
- A rule written for that moment fires. `package-jev-v2` replaces the Jev rule with "When a question needs a judgment by meaning over more items than you can read in full (about 20 or more …), do not judge them from titles, samples, or keywords: classify the full text of each item with Jev …". One batch with `package`, 8 runs each (1.17 $): 7 of 8 runs call Jev, F1 0.79 against 0.70 (+0.09 ± 0.03 over 8 pairs; precision 0.81 against 0.75, recall 0.78 against 0.66), at 8.97 ¢ against 5.70 ¢ (+3.27 ± 0.90 ¢, of it 0.50 ¢ for Jev) and 29 against 13 seconds. Not yet run on the other tracker tasks.
- A shorter rule works when it keeps the prohibition and names the script. Two further batches against `package-jev-v2`, 8 runs per variant (2.69 $ with the batch below). Runs that call Jev, and F1, over all batches:

| Variant | Jev rule | Runs that call Jev | F1 | Cost |
| --- | --- | --- | --- | --- |
| `package` | the shipped rule | 0 of 24 | 0.70 | 5.72 ¢ |
| `package-jev-v2` | prohibition, item kinds, count, low-confidence check, exclusions (75 words) | 18 of 24 | 0.78 | 8.80 ¢ |
| `package-jev-v3` | "To judge more texts by meaning than you can read in full, classify each full text with Jev in a codemode script (`models.classify`) instead of judging from titles, samples, or keywords." | 1 of 8 | 0.75 | 7.90 ¢ |
| `package-jev-v4` | "Do not judge many texts by meaning from their titles, from samples, or by keywords: classify the full text of each with Jev (`models.classify`) in the codemode script that fetches them." | 8 of 8 | 0.79 | 8.78 ¢ |

- The preference wording of `v3` makes the runs read more bodies themselves and leaves Jev unused; the prohibition of `v4` with the same content makes every run classify with Jev. This repeats the finding on file tool rules: a prohibition moves the model, a preference does not.
- A run's Jev calls cost about 0.57 ¢ in total: 150 issues with up to 4000 characters each are 135,000 input tokens.
- A recommendation works when it gives a reason, and not quite as well as the prohibition. Two more batches against `package-jev-v4`, 8 runs per variant (4.33 $ of 9.58 $ with the codemode batches below):

| Variant | Jev rule | Runs that call Jev | F1 | Cost |
| --- | --- | --- | --- | --- |
| `package-jev-v4` | prohibition (above) | 24 of 24 | 0.80 | 9.52 ¢ |
| `package-jev-v5` | "Judge many texts by meaning with Jev: classify the full text of each with `models.classify` in the codemode script that fetches them. Titles, samples, and keywords miss what a text says." | 6 of 8 | 0.77 | 8.69 ¢ |
| `package-jev-v8` | "Let Jev read many texts for you: `models.classify` in the codemode script that fetches them judges each full text by meaning for a fraction of a cent. That is cheaper than reading them yourself and more accurate than judging from titles or samples." | 6 of 8 | 0.77 | 9.02 ¢ |
| `package-jev-v9` | "To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing and saves you reading them." | 6 of 8 | 0.77 | 9.35 ¢ |
| `package-jev-v6` | "For a judgment by meaning over many texts, fetch them in a codemode script and classify the full text of each with Jev (`models.classify`)." | 0 of 8 | 0.73 | 7.77 ¢ |
| `package-jev-v7` | "Classify many texts by meaning with Jev (`models.classify`) in the codemode script that fetches them, from each full text." | 1 of 8 | 0.73 | 7.32 ¢ |

- With a reason, 18 of 24 runs call Jev, whether the reason is what titles miss or what Jev saves; without one, 2 of 24 (`v3`, `v6`, `v7`).
- Place and refinements of the recommendation are not resolved by 8 runs per variant. One more batch (3.04 $): `package-jev-v9` again 2 of 8; the same sentence in a `<codemode>` section of its own 4 of 8 (`package-jev-v9-section`), at the top of the `<jev_classification>` reference 4 of 8 (`package-jev-v9-reference`); starting with "Too many texts to read for a judgment by meaning?" 2 of 8 (`package-jev-v10`); with "and judges better than their titles do" as a third reason 6 of 8 (`package-jev-v11`). F1 0.73 to 0.78. The same sentence gave 6 of 8 and 2 of 8 in two batches.
- Over all batches a recommendation with a reason makes 36 of 64 runs call Jev, the prohibition 24 of 24, a recommendation without a reason 2 of 24.
- A prohibition alone is not enough; it must name what the runs do instead. A rule another Pi user wrote, "When a task needs the same fixed-format judgment over many items (issues, log lines, test failures, commits, messages), do not judge them yourself. Write a codemode script, pick a model via models.getAvailableOfType("classifier") (prefer typesafe/jev-latest), and call models.classify(model, { state, questions }).", makes 0 of 8 runs call Jev as a codemode rule (`package-jev-user-rule-v1`, F1 0.67) and 3 of 8 as a section under its heading "## Decision models (Jev)" (`package-jev-user-section-v1`, F1 0.70), against 8 of 8 for `package-jev-v4` (2.10 $; the section in a batch of its own, because its first batch ran with a literal `\n` after the heading and gave 2 of 8). The runs still judge the titles; "fixed-format judgment" and "yourself" do not describe that to them, "from their titles" does.
- A fact without an instruction does less than the recommendation, and the one-line tool description is at least as good a place as the rules. One batch of 16 runs per variant (5.12 $). The fact is "Jev (`models.classify` in a codemode script) reads full texts for a fraction of a cent per hundred and judges them by meaning more accurately than a pass over their titles, samples, or keywords."; the recommendation is that of `package-jev-v11`. "Snippet" appends the sentence to codemode's line in the tools section ("Run JavaScript that calls other tools. …") and leaves the rules to Pi.

| Variant | Sentence | Place | Runs that call Jev | F1 | Cost |
| --- | --- | --- | --- | --- | --- |
| `package-jev-v11` | recommendation | rule | 11 of 16 | 0.78 | 8.44 ¢ |
| `package-jev-v11-snippet` | recommendation | tools section | 14 of 16 | 0.79 | 9.26 ¢ |
| `package-jev-fact-v1` | fact | rule | 5 of 16 | 0.73 | 6.77 ¢ |
| `package-jev-fact-snippet-v1` | fact | tools section | 9 of 16 | 0.74 | 7.56 ¢ |

- Recommendation against fact: 25 of 32 against 14 of 32. Tools section against rule: 23 of 32 against 16 of 32, a lead. The full tool description in the request was not tested: the `claude-code` provider fires no `before_provider_request`, so an extension cannot change it there.
- `package-jev-v11-snippet` on the two other tracker tasks, 8 runs per variant (2.23 $). On `tracker-classify-kind`, whose titles say nothing, 8 of 8 runs call Jev (7 of 8 with the old rule), all solved, and the run costs 3.40 ¢ against 6.49 ¢ (−3.09 ± 0.29 ¢): the runs fetch and classify in one script. On `tracker-filter-details`, an exact match, 1 of 8 runs calls Jev and then confirms with a regex (4.82 ¢, solved); the variant costs 5.93 ¢ against 5.31 ¢ for `baseline` (+0.63 ± 0.46 ¢) and 6.79 ¢ for the package with the old rule (+1.48 ± 0.95 ¢).
- The package ships this hint since 2026-11-30 in place of the old Jev rule. `package` itself then gives 6 of 8 runs with Jev on `tracker-classify-real`, F1 0.78, 8.27 ¢ (0.66 $). From that date the other `package-*` variants load the hint too, so the `package-jev-*` results above cannot be repeated with them.
- One combined text does worse than the Jev hint alone. The `package-script-jev-*-v1` variants replace the hint on codemode's line with the sentence of `codemode-one-script-v7` ("If you plan to use codemode for a task, start with it and make no direct calls first: …") followed by a Jev clause. One batch on `tracker-classify-real`, 8 runs per variant (3.02 $):

| Variant | Jev clause | Runs that call Jev | First call is a script | F1 | Cost |
| --- | --- | --- | --- | --- | --- |
| `package` | the shipped hint alone | 7 of 8 | 7 of 8 | 0.79 | 8.54 ¢ |
| `package-script-jev-a-v1` | "Use Jev (`models.classify`) for classification when needed." | 0 of 8 | 1 of 8 | 0.69 | 5.71 ¢ |
| `package-script-jev-b-v1` | "To judge many texts by meaning there, classify each full text with Jev (`models.classify`): it costs almost nothing, is extremely fast and judges reliably." | 1 of 8 | 1 of 8 | 0.71 | 6.68 ¢ |
| `package-script-jev-c1-v1` | the same ending in ", and judges better than skimming them." | 5 of 8 | 4 of 8 | 0.75 | 9.30 ¢ |
| `package-script-jev-c2-v1` | the same ending in ", and reads every text in full." | 2 of 8 | 2 of 8 | 0.75 | 7.56 ¢ |

- The condition "If you plan to use codemode" does not hold on this task: the runs plan to judge the titles, so the sentence in front does not bring them into a script, and the Jev clause behind it is read as part of a case that does not apply. The shipped hint starts with the task ("To judge many texts by meaning"), and with it 7 of 8 runs start with a script. Among the clauses only the comparison with the model's own shortcut keeps part of the effect.
- The reason has to name the shortcut the runs take. Two other endings of the shipped hint, same place, one batch of 16 runs per variant on `tracker-classify-real` (3.25 $): "…, saves you reading them, and judges better than skimming them." (`package-jev-skim-v1`) 2 of 16 runs with Jev, F1 0.72; "…, is extremely fast and judges reliably." (`package-jev-fast-v1`) 1 of 16, F1 0.72; the shipped "… and judges better than their titles do." 11 of 16, F1 0.76. No run of the two variants starts with a script, 10 of 16 with the shipped hint do. Over all batches the shipped hint makes 38 of 48 runs call Jev.
- Reasons that doubt an unread judgment in general, or that state Jev's published strengths, do not work either. One batch of 16 runs per variant (4.22 $): "…: you have not read these texts in full, and Jev reads each one for almost nothing." (`package-jev-unread-v1`) 1 of 16 runs with Jev; "…: a judgment on texts you have not read in full is a guess; Jev reads each one, fast and for almost nothing." (`package-jev-guess-v1`) 3 of 16; "…: on classification Jev is about as accurate as you, far faster and cheaper, and returns a confidence, so you review only the uncertain ones." (`package-jev-parity-v1`) 1 of 16; the shipped hint 11 of 16. The reasoning of the runs says why: "most are clear from the title alone". Five general endings together reach 8 of 80 runs, the ending that names the titles 49 of 64.
- Other shortcuts in the reason, 2026-12-01, one batch of 16 runs per variant on `tracker-classify-real` (5.81 $). All variants keep the shipped hint up to "saves you reading them, and judges" (`jev-hint-variants.mjs`):

| Variant | Ending | Runs that call Jev | F1 | Difference in F1 | Cost |
| --- | --- | --- | --- | --- | --- |
| `package` | "better than their titles do." | 15 of 16 | 0.81 | | 9.30 ¢ |
| `package-jev-example-v1` | "better than a partial view of them does, such as the titles of issues." | 14 of 16 | 0.77 | −0.04 ± 0.02 | 7.18 ¢ |
| `package-jev-titles-regex-v1` | "better than their titles or a regex do." | 7 of 16 | 0.74 | −0.07 ± 0.02 | 8.08 ¢ |
| `package-jev-regex-v1` | "in most cases better than a regex does." | 2 of 16 | 0.69 | −0.12 ± 0.01 | 6.24 ¢ |
| `package-jev-listing-v1` | "better than what a listing of them shows." | 2 of 16 | 0.70 | −0.11 ± 0.01 | 5.50 ¢ |

- A regex is not the shortcut these runs take, so naming it does nothing, and next to the titles it halves their effect. "A listing" is not recognized either.
- A general reason with the titles as its example fires as often as the shipped hint (14 against 15 of 16). It costs 2.11 ± 0.56 ¢ less and scores 0.04 lower, because fewer runs follow the classification with a second script that reads the uncertain issues: 9 of 14 runs with Jev against 14 of 15. Runs with that second script reach F1 0.80 and 0.81, runs without it 0.75 and 0.78.
- A hint without "titles" works when it names the question as a classification. Three starts of the sentence, 2026-12-01, one batch of 16 runs per variant on `tracker-classify-real` (4.82 $):

| Variant | Hint | Runs that call Jev | F1 | Difference in F1 | Cost |
| --- | --- | --- | --- | --- | --- |
| `package` | the shipped hint | 15 of 16 | 0.78 | | 8.91 ¢ |
| `package-jev-kind-v1` | "Asking which of many texts are of a kind is a classification: run it with Jev (`models.classify`) on each full text in the codemode script that fetches them. It is fast and costs almost nothing." | 15 of 16 | 0.79 | +0.01 ± 0.02 | 8.61 ¢ |
| `package-jev-task-v1` | "To find, sort, or filter many items by what they mean, classify the full text of each with Jev (`models.classify`) in the codemode script that fetches them: it is fast, costs almost nothing, and saves you reading them." | 4 of 16 | 0.72 | −0.06 ± 0.02 | 6.80 ¢ |
| `package-jev-find-v1` | "Classification with Jev (`models.classify`) in a codemode script is the efficient and fast way to find which of many texts match a question: it reads each full text for almost nothing." | 1 of 16 | 0.71 | −0.07 ± 0.02 | 5.78 ¢ |

- `package-jev-kind-v1` on the other tasks against `package`, 8 runs per variant and task in one batch (3.95 $):

| Task | Runs that call Jev, `package` | `package-jev-kind-v1` | F1, both | Cost difference | Seconds difference |
| --- | --- | --- | --- | --- | --- |
| `tracker-classify-kind` | 7 of 8 | 8 of 8 | 1.00 | −0.19 ± 0.21 ¢ | +0.7 ± 0.5 |
| `file-classify-reviews` | 7 of 8 | 8 of 8 | 0.40 | +2.76 ± 1.24 ¢ | +6.3 ± 3.6 |
| `file-classify-reviews-few` | 0 of 8 | 0 of 8 | 0.43 and 0.44 | +0.07 ± 0.06 ¢ | +0.1 ± 0.2 |
| `tracker-filter-details` | 0 of 8 | 1 of 8 | all solved | +0.40 ± 0.73 ¢ | −0.3 ± 0.8 |

- It fires where the shipped hint fires and stays silent on few texts. On the 300 review comments it costs more in this batch; `package` cost 9.75 ¢ there against 12.7 to 12.8 ¢ in the two earlier batches, so the difference needs a second batch. On the exact match one run of 8 calls Jev, as one run of 8 with the shipped hint did before.
- Why this start works and the other two do not is not determined. It states what the question is, where "To find, sort, or filter" and "the efficient and fast way to find" describe the tool.
- A second batch confirms it, 16 runs per variant and task (6.46 $): on `tracker-classify-real` 16 of 16 runs call Jev against 12 of 16 for the hint with the titles, F1 0.80 for both (+0.01 ± 0.01), cost +0.76 ± 0.48 ¢; on `file-classify-reviews` 16 against 14 of 16, cost +0.12 ± 1.08 ¢, so the cost difference of the first batch does not repeat. F1 there is 0.37 against 0.41 by the benchmark's rule and 0.40 against 0.41 when one answer is read by its list of ids: that answer added a remark with one id after the list, and the rule scores the last line that names an id.
- Over both batches `package-jev-kind-v1` makes 31 of 32 runs on the real issues call Jev; the hint with the titles 98 of 120 over nine batches. The package ships `package-jev-kind-v1` since 2026-12-01.
- Where no shortcut tempts, the hint needs no such reason: on `tracker-classify-kind`, whose titles say nothing, 8 of 8 runs call Jev.

Texts without titles, same date and setup. `file-classify-reviews` asks which of 300 review comments in a 230 kB file point out a functional problem. The comments are a sample of the 1030 manually labelled Python review comments of [busraicoz/crc-py-dataset](https://github.com/busraicoz/crc-py-dataset) (MIT; `data/review-comments.jsonl`, selection in `review-data.mjs`); their category is the reference, 71 are `functional`. `baseline` against `package`, 8 runs each (1.94 $):

| Variant | Runs that call Jev | Precision | Recall | F1 | Tool calls | Cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` | 0 of 8 | 0.63 | 0.31 | 0.42 | 3.0 | 11.44 ¢ | 21 |
| `package` | 6 of 8 | 0.58 | 0.31 | 0.40 | 4.1 | 12.84 ¢ | 38 |

- The hint fires without titles: 6 of 8 runs classify with Jev, none without the package.
- It buys nothing here. Without the hint every run prints the 300 comments (41,000 characters) and judges them itself; with Jev the answers agree with the labels no better (F1 0.40 against 0.42) and the run costs +1.40 ± 1.04 ¢ and 17 ± 4 seconds more. Both find a third of the labelled comments, so the task does not separate good from bad judgments: the labels follow a taxonomy the prompt only sketches.
- In the runs with Jev the first script usually fails: `tools.read` cuts the file at 50 kB and appends a notice, so parsing the lines throws, and a second script reads the file with `tools.bash`.
- Why Jev adds time here and not on the real issues, over 144 runs of four batches: on the issues a run without Jev reads 23,000 characters (the titles) and a run with Jev 18,500, of them 15,400 after the classification in one more call; on the review comments a run without Jev reads 60,000 characters and a run with Jev still 37,200, of them 36,200 after the classification in 2.2 more calls. The runs do not trust the result ("the classifier output is too noisy to trust") and read the comments anyway.
- The noise comes from the question, not from what the runs pass to Jev. Jev called directly on the 300 comments with the task's question as a yes/no question (2026-12-01, 600 calls, under 1 ¢): F1 0.45 with the comment alone and 0.41 with comment, file, and diff hunk, as every run passes them; 17 of 300 answers change sides. Only 16 comments get a probability of 0.9 or more, 75 % of them labelled `functional`; 147 get less than 0.1, 88 % of them labelled otherwise; 137 lie between. Sonnet alone (0.42), Sonnet with Jev (0.40), and Jev alone agree with the labels about equally, so on this question no wording of the hint can make Jev pay off.

A sharper amount in the hint, night of 2026-11-30 to 2026-12-01, both tasks, 8 runs per variant and task. `package-jev-readable-v1` starts with "To judge more texts by meaning than you can read in full"; `package-jev-fit-v1` keeps the shipped hint and adds "Full texts that fit one tool result are faster to read yourself." Sonnet 5.5 through `claude-code`, thinking `medium` (64 runs, 6.50 $):

| Variant | Real issues: runs with Jev | F1 | Cost | Review comments: runs with Jev | F1 | Cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` | 0 of 8 | 0.68 | 5.83 ¢ | 0 of 8 | 0.42 | 12.14 ¢ | 21 |
| `package` | 7 of 8 | 0.78 | 9.29 ¢ | 7 of 8 | 0.41 | 12.73 ¢ | 37 |
| `package-jev-readable-v1` | 4 of 8 | 0.77 | 8.59 ¢ | 8 of 8 | 0.40 | 12.93 ¢ | 40 |
| `package-jev-fit-v1` | 5 of 8 | 0.77 | 7.98 ¢ | 6 of 8 | 0.40 | 11.77 ¢ | 34 |

- Neither wording does what it is for: on the review comments the runs still call Jev (8 and 6 of 8), and on the real issues fewer do (4 and 5 of 8 against 7 of 8). Eight runs do not separate 7 from 5.
- The review task is not a clear case of "few texts". The file holds 230 kB with the diff hunks; the comments alone are 41 kB, just under the 50 kB of one tool result. With `package-jev-fit-v1` the runs weigh exactly that ("reading all of the comments would be about 217KB … I'm leaning toward a classifier"). A test of the amount needs a task whose texts fit a result by a wide margin.
- On the review comments Jev costs time in every batch (13 to 17 seconds) and changes F1 nowhere (0.39 to 0.42). The cost difference is not stable: +1.40 ± 1.04 ¢ and +0.59 ¢ through `claude-code`, −1.61 ¢ through `anthropic`.

The same variants through Pi's built-in `anthropic` provider, Sonnet 5.5, thinking `medium` (64 runs, 3.43 $):

| Variant | Real issues: runs with Jev | F1 | Cost | Review comments: runs with Jev | F1 | Cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` | 0 of 8 | 0.67 | 3.49 ¢ | 0 of 8 | 0.41 | 7.89 ¢ | 23 |
| `package` | 1 of 8 | 0.70 | 3.92 ¢ | 8 of 8 | 0.40 | 6.28 ¢ | 37 |
| `package-jev-readable-v1` | 2 of 8 | 0.70 | 4.00 ¢ | 8 of 8 | 0.39 | 6.74 ¢ | 42 |
| `package-jev-fit-v1` | 1 of 8 | 0.67 | 3.58 ¢ | 7 of 8 | 0.41 | 7.00 ¢ | 33 |

- The result on the real issues does not carry over to the `anthropic` provider: the shipped hint makes 1 of 8 runs call Jev there, against 7 of 8 through `claude-code` an hour later and 49 of 64 before. The runs list the issues directly and judge the titles ("by their titles alone, since those are mostly enough to judge"), as they do without the hint.
- The cause is not determined. One captured request per provider shows the same Pi system prompt (apart from the working directory) and the same tool descriptions. They differ in what surrounds it: `claude-code` adds an identity block ("You are a Claude agent, built on Anthropic's Claude Agent SDK.") and an environment message with working directory, platform, model, and date, and sends effort `medium` at the top level; `anthropic` sends top-level effort `low` with an effort marker `medium` after the user message, and `strict` on the four built-in file tools.
- Costs of the two providers are not comparable run by run: with similar output tokens the `anthropic` runs report about 40 % less.

Haiku 5.5 with thinking `max` through `anthropic`, same variants: the account's credit ran out, 41 of 64 runs completed (11.19 $).

| Variant | Real issues: runs | Runs with Jev | F1 | Cost | Seconds | Review comments: runs | Runs with Jev | F1 | Cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` | 6 | 0 | 0.79 | 13.81 ¢ | 345 | 5 | 0 | 0.40 | 42.94 ¢ | 533 |
| `package` | 6 | 6 | 0.76 | 14.43 ¢ | 360 | 4 | 4 | 0.41 | 39.71 ¢ | 585 |
| `package-jev-readable-v1` | 6 | 5 | 0.75 | 15.63 ¢ | 384 | 4 | 4 | 0.40 | 41.57 ¢ | 594 |
| `package-jev-fit-v1` | 6 | 6 | 0.77 | 12.29 ¢ | 345 | 4 | 4 | 0.40 | 39.76 ¢ | 635 |

- At `max` Haiku takes no shortcut: without the hint every run on the real issues fetches the bodies in scripts and reads them (161,000 result characters, recall 0.92). The hint makes it call Jev and changes neither F1 nor cost.
- A run writes 80,000 to 145,000 output tokens and takes 6 to 10 minutes, so this setup is too expensive for wording comparisons.

Few texts, same night, Sonnet 5.5 through `claude-code`. `file-classify-reviews-few` asks the same question about 43 of the comments without their diff hunks, a 15 kB file that one tool result holds; 10 are `functional`. 8 runs per variant (1.18 $):

| Variant | Runs that call Jev | F1 | Tool calls | Cost | Seconds |
| --- | --- | --- | --- | --- | --- |
| `baseline` | 0 of 8 | 0.42 | 2.9 | 4.32 ¢ | 12 |
| `package` | 0 of 8 | 0.43 | 2.0 | 3.46 ¢ | 9 |
| `package-jev-readable-v1` | 0 of 8 | 0.45 | 2.0 | 3.51 ¢ | 9 |
| `package-jev-fit-v1` | 0 of 8 | 0.43 | 2.0 | 3.49 ¢ | 8 |

- The shipped hint does not fire on few texts: no run with any variant writes a script; every run prints the comments and judges them itself. The amount needs no sharper wording for this case.
- The package is cheaper than `baseline` here (−0.86 ± 0.14 ¢, one call fewer): with it every run prints the comments with `jq`, without it none does; 7 of 8 runs cut the lines with `cut -c` and need a third call for the comments that were cut off.
- Between 43 and 300 comments the hint starts to fire; where the comments alone fill most of a tool result (41 kB of 50 kB), Jev costs 13 to 17 seconds and changes no answer.
- The issue texts are from this repository and talk about tools, prompts, and Jev itself. No run showed a sign of following them; the fixture rule that keeps such texts out does not hold for this task.

## Results on the generated fixture

These rounds used a generated 28-file repository and thirteen tasks that were checked by behavior, not by diff. Both were replaced by the real repository above; they are in the history of `scripts/tool-fallback-bench/` up to commit `6694b6ea`, and their recorded runs cannot be measured again.

2026-11-28 and 2026-11-29, Pi 1.7.0, thinking `medium`. `claude-code` provider: 5 to 20 runs per task and variant, 2984 runs. `anthropic` provider control: 94 runs. Every run solved its task.

### Sonnet 5.5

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

### Haiku 5.5

| Variant | `read` share (views) | `read` share (changes) | `edit` share (changes) | `read` share (`long-*`) |
| --- | --- | --- | --- | --- |
| `baseline` | 38% | 16% | 98% | 0% |
| `rules-v1` | 100% | 68% | 100% | 61% |
| `reminder-v3-short` | 100% | 61% | 100% | 61% |
| `reminder-v2` | 100% | 91% | 100% | 81% |

### Provider control

The `claude-code` provider passes Pi's system prompt complete: a request dump (`PI_CLAUDE_CODE_DEBUG_DIR`) of a `rules-v1` run shows three `system` blocks, a billing header, Claude Code's one-line identity, and Pi's prompt with both rules, followed by the user message and an environment message that Claude Code adds with role `system`.

The same model through Pi's built-in `anthropic` provider, 3 runs per task and variant, behaves alike:

| Variant | `read` share (views) | `edit` share (changes) |
| --- | --- | --- |
| `baseline` | 0% | 25% |
| `rules-v1` | 0% | 25% |
| `reminder-v2` | 89% | 58% |

### Diagnostics: does system prompt text steer Sonnet?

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

### Rules list only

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

### With `codemode`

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

### What the rules cost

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

## Findings

- Sonnet chooses `codemode` by the task, not by the rules: never where one `bash` command does the job, always where a tool that `bash` cannot replace needs many calls. There it saves 85% of the cost under Pi's own rule, and the package's guidance makes its scripts return more and cost more (see Results on codemode).
- The Jev rule switches Jev on only where nothing else answers the question: with it Sonnet classifies issues with Jev in every run of a task whose titles say nothing, and in no run on 150 real issues, where it judges the titles itself. No task shows a better answer or a lower cost from the rule; on an exact-match task its text costs 1.8 ¢ per run. Jev called directly on the real issue bodies beats the title judgment (F1 0.76 against 0.69) for under 1 ¢.
- A long line is not stopped by prompt text but by the tool. On a search that hits a bundled file, every run without a limit per line takes a 44 kB line into the context, whatever the prompt says; cutting lines of `bash` results at 2000 characters with a note ends that, at a quarter of the cost and with no unsolved run (see Results on output size).
- The working directory is part of the prompt. Run directories named after variant and task changed what the model did.
- The rules buy tool use, not results. Every run solved its task with and without them, on the generated fixture and on a real repository with a diff check; with them Sonnet needs more calls and output tokens, and about 10% more cost and time on `long-session`.
- The fallback reproduces in short tasks. Without help, Sonnet views files through `bash` in every view run and changes three of four files through `bash`, mostly with `sed -i`.
- Sonnet reads and follows the system prompt: an unrelated instruction was followed in 15 of 15 runs, and the provider passes the prompt complete (see Provider control).
- Wording decides for views. A preference ("use read instead of cat") leaves Sonnet at 0–60%; a prohibition ("never run cat, head, tail, sed … in bash") or the reminder's wording reaches 100% from the system prompt.
- Place decides for changes. The same words stop `sed -i` attempts in 9 of 10 runs before Pi's prompt or next to the user's prompt, in about half the runs as the last section, and in none as bullets of `read` and `edit`.
- Inside the rules list, the owning tool decides. Prohibitions work as bullets of `bash`, the tool they limit, and not as bullets of `read` and `edit` or as general guidelines.
- A script tool named in the exception gets used: "write it with perl -pi" made Sonnet run `perl -pi` for single edits.
- The exception for mechanical changes costs Sonnet two of five runs on different replacements in different files, and Haiku ignores it. Without it, Sonnet makes twelve `edit` calls for one mechanical change.
- The prompt is not too full: the same words in a two-sentence system prompt do no better than in Pi's.
- `edit` share overstates compliance for Sonnet. It often writes `sed -i ''`, which fails with GNU sed, and then falls back to `edit`. Count the attempts.
- A short message next to the user's prompt moves both models to `read` and `edit` at no cost in turns. It holds for a run of 15 tool calls and, when sent once, for two later prompts in the same session.
- The exception for mechanical changes matters: without it, the same change in twelve files costs four times the output tokens.
- A note after the `bash` call has no effect in short tasks. Blocking the call works, costs a turn per block, and also blocks the mechanical case.
- 87 of the first 795 runs (75 of 575 with Sonnet, 12 of 220 with Haiku) called `sed -i ''`, the BSD form, on a host with GNU sed. The benchmark does not load the `<shell>` section of `supi-pi-patches` that names the installed `sed`.

## Limits

- The results on the generated fixture share its limits: 28 files with 658 lines, the largest 124 lines, single-line replacements, and no check for a replacement that matched too much.
- Truncated `bash` output is not tested. In 78 sessions, 6 of 3502 `bash` calls were truncated, none of them a view of a project file: models limit the output themselves.
- The real repository is small and public: 171 files, and the model may know its files from training. The change tasks give their result in the prompt, so only `lookup-large-file` can be answered from memory.
- A diff check needs a task with one right result. Prompts therefore state the result exactly, which real requests rarely do.
- Every round before the one in Results on output size ran in directories named after variant and task, such as `rules-v6-never-bash/change-mechanical-many`. The task name was the same for all variants of a comparison; the variant name was not. How much that moved the tool shares of those rounds is not measured.
- The `reduce` tasks are view tasks on generated files in a short session, and only `reduce-long-lines` is measured with opaque directories. Session logs show the flood with Opus 5.5 and Fable 5.2 in long sessions; neither is measured here.
- Three runs per task and variant show only large differences. Nine solved of nine still allows a solved share of 70%.
- Short tasks with a bare prompt. Real sessions carry far more context; `long-feature` reaches 20 tool calls, not hundreds. Haiku's `read` share drops inside `long-feature` (71% with `reminder-v2`), which suggests that a reminder fades within a long run.
- Five to twenty runs per cell. Differences below about 30 points are noise; the conclusions above rest on differences of 70 points or more. Identical prompts gave 8 to 15 of 20 on `change-different-files`, so findings from single 10-run cells in the later rounds are leads, not results.
- One provider and two Claude models. Other providers deliver custom messages and system prompts differently.
- `bash` views are detected by command name and file argument. Views through other programs, and files that a search prints in full, are not counted.
- Variants were tuned on the non-held-out tasks. Only two held-out tasks exist.
