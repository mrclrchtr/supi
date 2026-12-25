# Tool fallback benchmark

`scripts/tool-fallback-bench/` measures, per prompt variant, whether a run solved its task and what it cost, and whether the agent viewed and changed files with Pi's `read`, `edit`, and `write` or through `bash`. It complements session-log measurements ([#705](https://github.com/mrclrchtr/supi/issues/705)): the benchmark isolates one variable in short tasks, session logs show the effect in real work.

```bash
node scripts/tool-fallback-bench/run.mjs --model claude-code/claude-sonnet-5-5 \
  --extension ~/path/to/provider-package --variants baseline,rules-v8-flat-scripts --out /tmp/tfb
node scripts/tool-fallback-bench/run.mjs --report /tmp/tfb --tasks change-escaped-block
node scripts/tool-fallback-bench/run.mjs --report /tmp/tfb-1 --report /tmp/tfb-2 --control package
```

## Failures and resuming a batch

After two runs end with rate-limit or authentication errors, the runner stops taking new jobs and lets active jobs finish. Any technical run failure sets exit code 1. A wrong answer or a failed tool call in a completed run is a measurement, not a reason to stop or retry.

To continue, repeat the original command with the same `--out` directory and add `--resume`. You can lower `--concurrency`. The runner checks the latest batch's configuration in `batch.json`, skips completed runs and gives missing or failed runs fresh fixtures with their original pairing indices. Keep the experiment code and extensions unchanged. Without `--resume`, a new batch starts even in an existing directory. Do not run two writers against the same directory.

`results.jsonl` retains all attempts. Reports use the latest attempt per batch, repetition, task and variant, so costs exclude superseded attempts. The error table groups failures by variant and cause. Two failed calls with the same cause in a single run count as one affected run and two failed attempts, even if the answer was correct. Unrecognized tool errors are grouped by tool.

## Method

- The default fixture is a public repository at a pinned commit (`fixture.mjs`: `yargs/yargs`, 171 files, the largest source file 2444 lines). A task can select a different pinned fixture, as `devkit-land` does for `mrclrchtr/devkit`. Each fixture is fetched once into a cache; each run gets a fresh copy with a one-commit history, so the agent finds no later commit to read a solution from. A public repository keeps the fixture free of this repository's own texts about tool choice.
- The run directory has an opaque name. The agent sees its working directory, and a name such as `truncate-v1/reduce-long-lines` changes its behavior ([Results on output size](tool-fallback-bench/output-size.md)).
- A task can load extensions and set environment variables of its own. The `tracker-*` tasks load two tracker tools with generated data (`tracker-data.mjs`). Three of them also load stubs of SuPi's tools of `model-only` exposure (`model-only-tools.ts`), which scripts cannot call.
- Each run starts `pi -p` in that copy with no discovered extensions, context files, skills, or MCP servers, and without Pi's built-in extensions. `--extension` adds what the model needs, such as a provider package or `builtin:codemode`; the `*-classify-*` tasks load `builtin:codemode` themselves. Global Pi settings still apply.
- Each run records the version of the `pi` binary, and the report names the versions above its tables. The runner warns when that version differs from the workspace's Pi dependency.
- A variant (`variants.mjs`) changes one thing through `variant-extension.ts`: per-tool rules, a prompt section, the rendered rules, a hidden message next to the prompt, a note on `bash` results, or a blocked `bash` call. A variant can also load an extension of this repository, such as `package` for `supi-pi-patches`. A variant is frozen once results refer to it.
- Tasks (`tasks.mjs`) are short user requests that never name a tool, with one decision each. Their shapes follow what 78 sessions showed to be common ([#711](https://github.com/mrclrchtr/supi/issues/711)): a multi-line block with characters that need escaping (`change-escaped-block`), several different replacements next to places that look alike (`change-distinct-lookalike`), the same replacement in 31 files, where a script is the right tool (`change-mechanical-many`), one place in a large file (`lookup-large-file`), and three small files (`view-small-files`).
- `--tasks quick`, the default, runs the three change tasks: 9 runs per variant with `--repeat 3`. Confirm a result with `--tasks all`.
- `--tasks reduce` runs three view tasks whose naive view floods the context. The fixture has no such files, so a task's `setup` generates them (`reduce-materials.mjs`, seeded) and adds them to the base commit: a vendored file that turns out to be a bundle with three lines of 44 kB (`reduce-long-lines`), a 90 kB JSON export on one line (`reduce-single-line-json`), and a 4000-test log (`reduce-log`). The first two shapes come from session logs: among the largest `bash` results of 82 sessions, several are `rg -n … | head` in bundled code, where `head` limits lines and one line has tens of kilobytes.
- A task is solved when the run changed exactly what the task's reference solution changes (`outcome.mjs`): the same files with the same content, compared against the fixture's commit, never by the tools used. A replacement that matched too much, too little, or nothing fails. A view task must change nothing, and its answer must name the expected facts. Files the agent leaves behind, such as a helper script, are counted and do not fail the task.
- Analysis (`analyze.mjs`) is deterministic. Viewed files: `read` calls against files that viewer commands (`cat`, `head`, `tail`, `sed -n`, …) print in `bash`, following `cd`, globs, and `for` loops. A changed file counts for `edit`/`write` when a successful call targeted it, otherwise for `bash`. Searches (`rg`, `grep`) are not views. Failed calls include a `bash` call that exits non-zero, such as a search without a match. `--report` measures recorded runs again, so analysis fixes apply to old runs.
- Result chars are the characters of text that all tool results of a run put into the context; the largest result is reported next to them. They show a flooded context directly, where tokens and cost mix it with caching.
- The report (`report.mjs`) starts with two tables: the measures per variant and task, with a 95% Wilson interval for the solved share, and the differences of each variant to the `--control` variant (default `baseline`) as mean ± standard error. Differences are paired by task, batch, and repetition, because cost and seconds are not comparable across batches.
- A task can score its answer against a reference instead of accepting or rejecting it (`score` and `minF1` in `tasks.mjs`), as the `tracker-classify-*` and `file-classify-*` tasks do. The report then adds a third table per task and variant: the runs whose script calls a classifier (`models.classify`), the runs that start with a script, precision, recall, F1 with its range, and the paired F1 difference to the control. The score takes the last line of the answer that names an item, so a remark with one item after the list lowers it.

## Wording experiments

Follow these steps before a prompt wording is tested, so runs are spent on a cause and not on guesses.

1. Reproduce the behavior with the control variant, 8 runs. Done when the report shows the gap as a number.
2. Read the reasoning of five control runs. Done when you can quote the sentence in which a run decides, such as "most are clear from the title alone". That sentence names the shortcut a wording has to address.
3. When the worth of a tool's result is in doubt, call the tool directly on the task's data first. Done when its score stands next to the model's own; one script costs cents and can end the experiment.
4. Write candidates that change one thing each and say which cause each addresses. Set the pass criterion as numbers, and state runs and expected cost. Done when the user has approved the proposal.
5. Stage 1: all candidates and the control in one batch on the task that separates them, 16 runs per variant. Done when each candidate passes or fails the criterion.
6. Stage 2: the passing candidate against the control on the other tasks, 8 runs each. Done when it fires where the control fires and stays silent where the tool is not needed.
7. Confirm with a second batch of stage 1 before the wording ships. Count runs over several batches with `--report <dir> --report <dir>`, never by adding numbers from earlier reports.
8. Record the result: the variant ids stay frozen, the measurement goes into the topic file below, and `packages/supi-pi-patches/README.md` states what was measured for a shipped patch.

What moved Sonnet 5.5 so far, as a start for step 4 ([Jev hint](tool-fallback-bench/jev.md), [generated fixture](tool-fallback-bench/generated-fixture.md)):

- A sentence that says what the question is, or that contradicts the shortcut the run takes, fires. Praise for a tool and general doubt do not.
- A tool's line in the tools section does at least as well as the rules list; in the rules list, a rule works under the tool it limits.
- A prohibition moves the model more reliably than a recommendation. The package ships recommendations by decision.

## Results

| Topic | File | Read when |
| --- | --- | --- |
| Tool choice and cost on the real repository | [real-repository.md](tool-fallback-bench/real-repository.md) | You compare rules for `read`/`edit` against `bash` |
| Long lines in `bash` results, the line limit | [output-size.md](tool-fallback-bench/output-size.md) | You change the limit or a task that floods the context |
| The three bash hints, one by one, Sonnet and Haiku; independent commands in one call | [bash-hints.md](tool-fallback-bench/bash-hints.md) | You change `bash-hints.ts` or consider a rule about combined commands |
| When scripts pay off, rules about `codemode` | [codemode.md](tool-fallback-bench/codemode.md) | You consider a rule about `codemode` |
| The Jev hint: wordings, places, tasks, providers | [jev.md](tool-fallback-bench/jev.md) | You change `jev-guidance.ts` or test a classifier |
| Rules, places, and reminders on the generated fixture; provider control | [generated-fixture.md](tool-fallback-bench/generated-fixture.md) | You need the history of the file tool rules |

What the package ships and what was measured for each patch: [`packages/supi-pi-patches/README.md`](../../packages/supi-pi-patches/README.md), "Why these patches".

## Findings

- Sonnet chooses `codemode` by the task, not by the rules: never where one `bash` command does the job, always where a tool that `bash` cannot replace needs many calls. There it saves 85% of the cost under Pi's own rule, and the package's guidance makes its scripts return more and cost more ([Results on codemode](tool-fallback-bench/codemode.md)).
- Telling the model which tools a script cannot call does not pay. Without a hint, a quarter of the runs that start agents from a script fail once and call the tool directly in the next turn; a rule that names those tools shows no difference beyond the spread of runs without it ([Results on codemode](tool-fallback-bench/codemode.md#tools-that-scripts-cannot-call)).
- A hint for Jev fires when it says what the question is. "Asking which of many texts are of a kind is a classification: run it with Jev …" on codemode's line in the tools section makes 31 of 32 runs on 150 real issues classify the full texts, where runs without it judge the titles; F1 rises from 0.68 to 0.80 for about 3 ¢ more per run. Praise for Jev and general doubt reach 9 of 96 runs. On 300 review comments the hint fires without a better answer, and through the `anthropic` provider an earlier wording fired in 1 of 8 runs ([Results on the Jev hint](tool-fallback-bench/jev.md)).
- A long line is not stopped by prompt text but by the tool. On a search that hits a bundled file, every run without a limit per line takes a 44 kB line into the context, whatever the prompt says; cutting lines of `bash` results at 2000 characters with a note ends that, at a quarter of the cost and with no unsolved run ([Results on output size](tool-fallback-bench/output-size.md)).
- The working directory is part of the prompt. Run directories named after variant and task changed what the model did.
- The rules buy tool use, not results. Every run solved its task with and without them, on the generated fixture and on a real repository with a diff check; with them Sonnet needs more calls and output tokens, and about 10% more cost and time on `long-session`.
- The fallback reproduces in short tasks. Without help, Sonnet views files through `bash` in every view run and changes three of four files through `bash`, mostly with `sed -i`.
- Sonnet reads and follows the system prompt: an unrelated instruction was followed in 15 of 15 runs, and the provider passes the prompt complete ([Provider control](tool-fallback-bench/generated-fixture.md#provider-control)).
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
- Every round before the one in [Results on output size](tool-fallback-bench/output-size.md) ran in directories named after variant and task, such as `rules-v6-never-bash/change-mechanical-many`. The task name was the same for all variants of a comparison; the variant name was not. How much that moved the tool shares of those rounds is not measured.
- The `reduce` tasks are view tasks on generated files in a short session, and only `reduce-long-lines` is measured with opaque directories. Session logs show the flood with Opus 5.5 and Fable 5.2 in long sessions; neither is measured here.
- Three runs per task and variant show only large differences. Nine solved of nine still allows a solved share of 70%.
- Short tasks with a bare prompt. Real sessions carry far more context; `long-feature` reaches 20 tool calls, not hundreds. Haiku's `read` share drops inside `long-feature` (71% with `reminder-v2`), which suggests that a reminder fades within a long run.
- Five to twenty runs per cell. Differences below about 30 points are noise; the conclusions above rest on differences of 70 points or more. Identical prompts gave 8 to 15 of 20 on `change-different-files`, so findings from single 10-run cells in the later rounds are leads, not results.
- One provider and two Claude models. Other providers deliver custom messages and system prompts differently.
- `bash` views are detected by command name and file argument. Views through other programs, and files that a search prints in full, are not counted.
- Variants were tuned on the non-held-out tasks. Only two held-out tasks exist.
