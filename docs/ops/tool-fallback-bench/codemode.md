# Results on codemode

Part of the [tool fallback benchmark](../tool-fallback-bench.md), which describes the method.

The hint for the Jev classifier has its own file: [Results on the Jev hint](jev.md).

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

## Locating source excerpts (#848)

Pi 1.9.0, `claude-code/claude-sonnet-5-6`, medium thinking, `--extension builtin:codemode`. The `devkit-land` task asks how land selects the per-commit command, handles a failed rebase exec and runs install hooks. The answer check looks for evidence of all three in text, not semantic correctness. The task names no tool.

Eight initial control runs averaged 146,000 result characters. Seven had a truncated tool result. All used Bash, none used codemode. Runs combined whole files such as `land.mjs` and `land.md` in one command, then went back for missing sections. The candidate added this to codemode's tool description, leaving Pi's rule alone: “When looking for specific information, locate relevant symbols or headings first. Return only the excerpts needed to answer the question.”

Stage 1, 16 pairs in a fresh batch. Truncated counts runs with a tool result flagged as truncated. View calls count direct reads and Bash calls that view files, not individual files or reads inside scripts.

| Variant | Solved | Result chars | Truncated | View calls | Runs with codemode | Cost per run |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `baseline` | 16/16 | 142,497 | 12 | 5.06 | 0 | 29.86 ¢ |
| `codemode-locate-v1-snippet` | 16/16 | 117,916 | 10 | 4.13 | 2 | 26.09 ¢ |

The paired difference was −24,581 ± 6,574 characters and −3.77 ± 1.22 ¢ (mean ± standard error). The 17.3% reduction missed the 25% threshold. Treating the cost reduction as exploratory, we set new criteria before running a separate confirmation batch: at least 10% lower cost and 10% fewer result characters with no drop in solved share. On the tracker regression task neither cost nor characters could increase by more than 10%, with no drop in solved share.

| Task | Pairs | Solved (control → hint) | Result chars | Cost per run |
| --- | ---: | --- | --- | --- |
| `tracker-filter-details` | 8 | 8 → 8 | 34,287 → 29,689 | 6.73 → 6.13 ¢ |
| `devkit-land` confirmation | 16 | 16 → 16 | 148,155 → 108,422 | 31.35 → 24.61 ¢ |

The confirmation met both thresholds (−26.8% characters, −21.5% cost). One technical failure was replaced with `--resume`. Across both devkit batches the paired differences were −32,157 ± 5,091 characters and −5.25 ± 0.92 ¢. Only 5 of 32 runs with the hint and no control runs called codemode, so this measures the tool description's effect on the whole task, not filtering inside scripts. The package adds the hint without replacing Pi's rule.

## Tools that scripts cannot call

2026-12-03, Pi 1.7.0, Sonnet 5.5 through `claude-code`, thinking `medium`, `codemode` declared ([#728](https://github.com/mrclrchtr/supi/issues/728)). `model-only-tools.ts` declares stubs of SuPi's six tools of `model-only` exposure (`agent_run`, `agent_result`, `agent_cancel`, `agent_list`, `review_run`, `ask_user`) next to the tracker tools. A script that calls one fails with Pi's error `tools.agent_run does not exist. … ALL_TOOLS lists every tool; …`. 68 runs, 5.68 $, all solved.

| Variant | Text | Runs on `tracker-delegate-each` | Runs with a script that failed on such a tool |
| --- | --- | --- | --- |
| `baseline` | none; Pi's `codemode` lists only the tools a script can call | 20 (8 + 12, two batches) | 5 (4 of 8, 1 of 12) |
| `model-only-rule-v1` | the rule `supi-pi-patches` appended to the `codemode` rules: "`agent_run`, … and `ask_user` are not callable from codemode scripts; call them directly." | 12 | 0 |
| `model-only-error-note-v1` | the rule's words for the one tool, appended to Pi's error | 12 | 0 (the note never fired) |

- Of the two tasks, only the one that starts agents provokes the mistake. In `tracker-delegate-each` ("For each open issue … reported against yargs 18.0.0 on zsh, have a separate agent draft a fix plan"), a script that filtered the issues sometimes ends with `tools.agent_run`. In `tracker-ask-pick` (filter, then ask the user which to fix) no script of 8 called `ask_user`.
- The mistake costs one turn. After the failure every run called `agent_run` directly; no run wrote another script or searched `ALL_TOOLS`, although Pi's error points there.
- The rule shows no benefit beyond the spread: `error-note` ran 12 runs without a failure that its note could act on, so runs without any hint vary from 0 of 12 to 4 of 8. Paired with `baseline` of the same batch, neither variant costs measurably more: `rule` −0.96 ± 1.07 ¢ on `tracker-delegate-each` and −0.79 ± 1.09 ¢ on the control `tracker-filter-model-only` (`tracker-filter-details` with the stubs declared, 8 runs each); `error-note` −1.20 ± 0.57 ¢ and +0.15 ± 1.21 ¢. Unlike the rules above, this one does not make scripts return more.
- The sentence "<name> is unavailable inside codemode; call it only directly." in each tool's description (`model-only-per-tool-v1`) was not measured beyond one run: it stood in the descriptions also without `codemode`.

`supi-pi-patches` therefore no longer adds the rule, and the tool descriptions do not get their sentence back.
