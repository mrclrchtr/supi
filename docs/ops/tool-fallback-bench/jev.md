# Results on the Jev hint

Part of the [tool fallback benchmark](../tool-fallback-bench.md), which describes the method.

The batches below were run with this command; variants, tasks, and `--repeat` are named per entry. `package` is the control wherever a `package-*` variant is compared.

```bash
node scripts/tool-fallback-bench/run.mjs --model claude-code/claude-sonnet-5-5 \
  --extension ~/path/to/pi-claude-code/src/index.ts --extension builtin:codemode \
  --variants package,package-jev-kind-v1 --tasks tracker-classify-real,file-classify-reviews \
  --repeat 16 --control package --thinking medium --out /tmp/tfb-jev
```

State on 2026-12-01: the package ships "Asking which of many texts are of a kind is a classification: run it with Jev (`models.classify`) on each full text in the codemode script that fetches them. It is fast and costs almost nothing." on codemode's line in the tools section (`package-jev-kind-v1`). The entries below are in the order they were measured, so earlier ones describe hints the package no longer ships.

2026-11-30, Pi 1.7.0, Sonnet 5.5 through `claude-code`, thinking `medium`, opaque run directories, as in [Results on codemode](codemode.md). `tracker-classify-kind` asks which open issues are about the documentation; the tracker's second data set has 78 open issues of four kinds whose wording shares its keywords (a defect report says "I followed the documentation", a documentation issue says "throws"). 8 runs per variant. `tracker-classify-kind-large` asks the same over 392 open issues, 6 runs per variant. 46 runs, 3.43 $. Cost includes the `models.classify` calls, which a `codemode` result reports itself. F1 compares the numbers on the answer's last line with the generated kinds.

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

The reference without the hint's help, 2026-12-03, Pi 1.8.0, Sonnet 5.5 through `claude-code`, thinking `medium` ([#724](https://github.com/mrclrchtr/supi/issues/724)). The `<jev_classification>` section costs about 350 tokens in every request; the variants keep the shipped hint and change only that section (`jev-hint-variants.mjs`). `package-jev-no-reference-v1` removes it, so Pi's pointer to `node_modules/@earendil-works/pi-coding-agent/docs/codemode.md` and the error of a wrong `models.classify` call remain. `package-jev-short-reference-v1` keeps the call with the model id, the `stopReason` comment, and "Review low-confidence answers yourself." (about 100 tokens). `package-jev-short-reference-v2` adds "At most four calls run at once; Promise.allSettled over all items is fine." Three batches with `package` as control, 4 runs per variant and task, in the last batch 8 on the review comments (68 runs, 7.58 $):

| Task | Variant | Runs | Runs that call Jev | F1 | Result chars | Cost | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Real issues | `package` | 8 | 8 | 0.81 and 0.82 | 43,721 | 11.12 ¢ | 25 |
| Real issues | `package-jev-no-reference-v1` | 4 | 4 | 0.80 | 112,843 | 24.75 ¢ | 49 |
| Real issues | `package-jev-short-reference-v1` | 4 | 4 | 0.79 | 50,852 | 12.38 ¢ | 54 |
| Real issues | `package-jev-short-reference-v2` | 4 | 4 | 0.80 | 48,592 | 11.66 ¢ | 25 |
| Review comments | `package` | 16 | 16 | 0.39 to 0.40 | 32,224 | 10.58 ¢ | 47 |
| Review comments | `package-jev-no-reference-v1` | 4 | 0 | 0.41 | 65,932 | 13.35 ¢ | 30 |
| Review comments | `package-jev-short-reference-v1` | 4 | 3 | 0.39 | 39,986 | 10.75 ¢ | 39 |
| Review comments | `package-jev-short-reference-v2` | 12 | 11 | 0.40 and 0.41 | 54,855 | 13.83 ¢ | 47 |

- Without the reference the runs on the real issues read the codemode docs first: 7 to 9 turns instead of 3, +13.1 ¢ per run. On the review comments no run calls Jev. The hint alone does not decide whether Jev is used; the reference in the prompt does too.
- Without the sentence on concurrent calls every script classifies in a `for` loop, one text after the other: 54 against 24 seconds in the same batch, 4 of 4 runs. With the sentence back every script uses `Promise.allSettled` again.
- The short reference with that sentence costs more on the review comments: +5.03 ¢ over 4 pairs and +2.66 ± 1.37 ¢ over 8 pairs in a second batch. The runs put more text into the context after the classification (+23,069 ± 9564 result chars over the 8 pairs). Which removed sentence holds that back is not determined; removed are "only the excerpt and context that decide the item", the answer shapes of `bool` and `score`, the note on question IDs, and "Return the failure count … keep confidences".
- F1 on the real issues is 0.02 lower with both short references (−0.02 ± 0.02 and −0.02 ± 0.01 over 4 pairs each), which 4 runs do not resolve. On 43 comments no run of any variant calls Jev (4 runs each, first batch).
- Decision: the package keeps the full reference. Every sentence removed so far carried a measured behavior, and the 200 to 350 tokens saved sit in the cached prefix, where a request pays a tenth of the input price for them; one classifying run with a shorter reference costs 3 ¢ or 30 seconds more. A skill or a codemode namespace was not measured: both load the text only after a decision the reference itself takes part in, as the runs without it show.
- A first batch of 36 runs is not counted (3.60 $): it ran without `--extension builtin:codemode`, which `-ne` requires, so no run had `codemode`.

## Tool lookup and the Jev reference (#806)

2026-12-13, Pi 1.9.0, Sonnet 5.5 through `claude-code`, thinking `medium`. Use the command above with `--pi "$PWD/node_modules/.bin/pi"`. The first batch compares `package`, `package-jev-lookup-v1` and `package-jev-lookup-v2` on `tracker-classify-real`, `file-classify-reviews` and `file-classify-reviews-few` with `--repeat 4`. The second repeats only the control and v2 on the first two tasks with `--repeat 8`. The 68 runs cost $5.69, excluding a single setup check. The table shows means per run except for counts.

All three keep the hint on the tool line. v1 replaces the introduction with directions to use `api()` for tools and the docs for other model APIs. v2 also shortens the example, answer shapes and usage notes, saving about 80 tokens against the control.

| Batch | Task | Reference | Jev / runs | F1 | Cost ¢ | Seconds |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 150 issues | package | 4/4 | 0.82 | 9.02 | 24.0 |
| 1 | 150 issues | v1 | 4/4 | 0.80 | 9.09 | 22.8 |
| 1 | 150 issues | v2 | 4/4 | 0.82 | 8.58 | 23.1 |
| 1 | 300 comments | package | 4/4 | 0.41 | 11.58 | 40.8 |
| 1 | 300 comments | v1 | 4/4 | 0.38 | 10.92 | 51.2 |
| 1 | 300 comments | v2 | 4/4 | 0.39 | 10.82 | 44.1 |
| 1 | 43 comments | package | 0/4 | 0.43 | 3.29 | 8.0 |
| 1 | 43 comments | v1 | 0/4 | 0.43 | 3.22 | 7.6 |
| 1 | 43 comments | v2 | 0/4 | 0.45 | 3.39 | 9.4 |
| 2 | 150 issues | package | 8/8 | 0.81 | 7.99 | 24.9 |
| 2 | 150 issues | v2 | 8/8 | 0.80 | 9.10 | 28.2 |
| 2 | 300 comments | package | 8/8 | 0.34 | 8.84 | 40.3 |
| 2 | 300 comments | v2 | 8/8 | 0.38 | 10.25 | 45.7 |

**Decision: keep the shipped prompt.** The new tool description did not prevent the hint from working. v1 repeats Pi's lookup instruction without a measured gain in quality. The small samples do not resolve the F1 differences (one control answer on 300 comments scored zero in batch 2). But v2 omits the required `{ true, false }` criteria for bool questions: nine distinct runs hit that validation error, against none for the other references. Its initial cost savings did not repeat.

Pi's [codemode handler](https://github.com/earendil-works/pi/blob/v1.9.0/packages/coding-agent/src/extensions/codemode/index.ts) replaces or deletes its section on each turn. Putting the hint there would depend on extension order. Keep the independent reference: [Pi's lookup](https://github.com/earendil-works/pi/blob/v1.9.0/packages/coding-agent/docs/codemode.md#find-tools) covers tools, not `models.classify`. Model API discovery belongs upstream, not in a SuPi shim. Defer an upstream proposal until there is a use case beyond replacing this reference: the earlier no-reference runs lost classifier calls before a lookup would happen.
