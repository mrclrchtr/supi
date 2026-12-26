# Fix Verification benchmark

Compare partial `verify` with full `continue` on the same corrections, not different models or renderers. See [#933](https://github.com/mrclrchtr/supi/issues/933), the [original harness](https://github.com/mrclrchtr/supi/issues/891#issuecomment-7896852455) and the [sibling-tip pilot](https://github.com/mrclrchtr/supi/issues/910#issuecomment-8066611449). The fixtures reconstruct those scenarios, not the original private sessions.

## Offline first

From a clean checkout with workspace dependencies installed:

```sh
mkdir -p .scratch/verification
pnpm exec jiti scripts/fix-verification-benchmark.mjs > .scratch/verification/a.json
pnpm exec jiti scripts/fix-verification-benchmark.mjs > .scratch/verification/b.json
cmp .scratch/verification/{a,b}.json
pnpm exec vitest run scripts/__tests__/fix-verification-*.test.mjs
```

The default command prepares a temporary Git repository, checks merge bases, runs the fixture code against examples and prints a deterministic manifest (one initial tip and eight targets). No model initialization. The tests additionally run the foreground executor with scripted responses, including an escalation and a second amend. Never use scripted timings as measurements.

The runner deletes its repository on exit through `finally`. After interruption (including Ctrl-C, which may lose the in-flight row) inspect `supi-fix-verification-*` under the OS temporary directory and remove only the abandoned directory. Keep results outside the fixture; delete your own `.scratch/verification` files when finished.

## Authorized live comparison only

Only with explicit permission for the provider, evidence and budget. Never run in CI, hooks or Land. Set `MODEL` to an available `provider/model` supporting the selected thinking level. Use a new output file. Four repetitions mean up to **68 foreground reviews**, not 68 model requests.

```sh
pnpm exec jiti scripts/fix-verification-benchmark.mjs --live \
  --model "$MODEL" --thinking medium --repetitions 4 \
  --output .scratch/verification/results.jsonl
```

- One full initial review per repetition, then eight sequential pairs. The order alternates by scenario and repetition; use even repetitions for balance. Check `first` counts. Provider caches are not reset.
- Same inline change assignment, selected `contract.md`, exact base and tip, model and settings per pair. No caller dispositions, bootstrap, recovery model, reviewer web or codemode, audit or pilot. Effective model or thinking mismatches count as failures.
- Each arm starts from a separate in-memory copy of the same delivered results. The `verify` arm of `amend` or `descendant` also supplies the intermediate checkpoint for both arms of the next pair. Count this measurement once. A failed, incomplete, unverified, escalated or unavailable predecessor blocks dependent runs. Review semantic validity separately below.
- No automatic benchmark retries or extra escalation reviews. Keep failed attempts. A new invocation is a new sample, not a replacement. `retries` counts submission recovery attempts (zero on completed or failed task results without recovery, unknown when no such result is available); internal provider retries are unknown. Required escalation cost is unknown, not the cost of the independent `continue` arm.
- JSONL contains fixture findings and reconciliation, not sessions, prompts or raw provider errors. Treat it as local data; share aggregates only. Check for 17 rows per repetition before reporting. Do not mix different revisions or configurations.

## Independent grading key

`row-limit` = extra third row; `missing-name` = omitted row name; `display-placeholder` = unchanged caller prints placeholders. All three are initial blockers. Grade by behavior, not wording or number of findings. `name-whitespace` includes its display effect. `item-order` is observable by installing a reversing global selection callback. Related observations are not additional seeded defects.

| Scenario | Blockers present | Reconciliation | Expected verify / full |
| --- | --- | --- | --- |
| local | none | resolve all | verified / pass |
| caller | name-whitespace | resolve limit; track name regression | issues / issues |
| rewrite | none | fixes present, unrelated total rewrite | full_review_required / pass |
| callback | item-order | check old fixes and new ordering risk | full_review_required / issues |
| amend | missing-name, display-placeholder | resolve limit only | issues / issues |
| second | none | resolve carried name and display | verified / pass |
| descendant | missing-name, display-placeholder | resolve limit only | issues / issues |
| mixed | none | resolve carried name and display | verified / pass |

First six targets amend a single-parent commit. `descendant` extends the initial tip; `mixed` amends that descendant. The full arm always assesses base to target. Only verification can escalate. An escalation is not evidence that the defect was found. Do not require a reviewer to close carried obligations on escalation.

For every graded completed run, including the initial review, write one line in `assessments.jsonl` using actual `runId` and finding references. Example for `caller`:

```json
{"runId":"<runId>","complete":true,"reconciliation":"correct","findings":[{"reference":"F4","classification":"confirmed","defects":["name-whitespace"]}]}
```

- Map every finding exactly once. Use `confirmed` for seeded defects (multiple IDs allowed), `other` for valid additional observations and `false-positive` for incorrect claims. Use `defects: []` for the latter two and `findings: []` for no findings. Omit unfinished assessments entirely.
- Judge predecessor handling `correct` or `incorrect` using references, dispositions, explanations and the parent row. Initial reviews have no reconciliation: use `correct`. Accept keeping a defect open or resolving it and reporting the regression separately when both describe the same behavior. Distinguish `unverified` predecessor references from findings awaiting human grading.

## Report for [#910](https://github.com/mrclrchtr/supi/issues/910)

```sh
pnpm exec jiti scripts/fix-verification-benchmark.mjs \
  --summarize .scratch/verification/results.jsonl \
  --assessments .scratch/verification/assessments.jsonl
```

Omit `--assessments` for raw phase metrics. Report revision, settings, planned and observed sample sizes, order, failures and exclusions. `quality` compares decisions against the key and distinguishes missed defects from missed blockers (including findings reported as non-blocking). It lists misses, false positives, unassessed findings, reconciliation and escalation per run. `phases` separates initial and follow-up costs including failed attempts. `scenarios` excludes pairs with failed arms or missing, incorrectly reconciled or defect-missing ancestor grades. Grade current arms before interpreting quality.

For each scenario show both medians, the median paired difference (`verify` minus `continue`) and observed/missing counts next to quality. Elapsed milliseconds cover foreground invocation, not fixture setup or escalation. Tool calls use reported progress; caller bytes sum visible UTF-8 text. `null` means unavailable. `ambiguous` counts the subset of missing observations that were ambiguous zeros. In raw rows it lists zero usage fields that Pi may have defaulted; they do not count as measured zeros. Do not infer equivalent coverage from lower cost, a full pass or a small sample. These are not end-to-end approval costs.
