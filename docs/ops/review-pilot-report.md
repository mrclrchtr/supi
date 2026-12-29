# Review pilot report

`scripts/review-pilot-report.mjs` compares reviewer models from opt-in Review pilot measurements and Finding Assessments in saved local Pi session files. It is part of the SuPi repository, not the installed package. It is read-only and aggregate, and needs neither **Debug** nor **Local reviewer replay**. Enable the pilot with **Review pilot** as described in the [supi-review README](../../packages/supi-review/README.md#review-pilot).

## Benchmark and reporting helpers

- [review-benchmark.mjs](../../scripts/review-benchmark.mjs) — reuse `benchmarkTask` for task metrics and `summarize` for one model, profile and thinking group.
- [review-history.mjs](../../scripts/review-history.mjs) — inventory delivered reviews and measure a fixed cohort from saved sessions.
- [review-pilot-report.mjs](../../scripts/review-pilot-report.mjs) — compare reviewer models using pilot measurements and Finding Assessments.
- [fix-verification-report.mjs](../../scripts/fix-verification-report.mjs) — join defect grades with matched `verify` and `continue` runs. See the [Fix Verification benchmark](fix-verification-benchmark.md) for fixtures and grading.

## Review history without pilot data

Use [review-history.mjs](../../scripts/review-history.mjs) for a read-only JSON inventory of delivered reviews. Use the [pilot report](#usage) instead for assessments, model comparisons, runtime and recovery. No pilot records does not mean no reviews.

```bash
node scripts/review-history.mjs --repo . --since 30d
node scripts/review-history.mjs --profile states --since 2026-12-01 --until 2027-01-01 --sample 5
```

- Session directory and date syntax match [Usage](#usage). Dates refer to the first recorded **delivery**, not review start. Use absolute dates and unchanged sessions to reproduce a sample.
- `--repo PATH` matches the recorded repository root (session cwd if unavailable). Sibling paths ending in `-wt<number>` group with the unsuffixed path. Other clones stay separate. `--profile ID` keeps only matching tasks. Use the actual profile name for filtering. Output preserves built-in names, hashes custom names and shows missing profiles as null.
- Each row contains completed tasks from a foreground result or complete background collection. Repeated call or batch IDs count once, including copied history. Missing, uncollected, failed and partial-only results do not establish coverage. Checkpoints distinguish initial reviews from continuations; verification is separate. Unknown rounds are not sampled.
- `--sample N` keeps up to N initial change reviews **per repository** after filtering. Keep the earliest delivery per diff hash, then choose chronological matches nearest evenly spaced times from first to last eligible delivery (midpoint for one). Findings never affect selection. Different revisions of one feature can still appear; check related changes and synthetic reviews manually.
- Totals cover selected tasks, not whole sessions. Token and cost summaries show sample count, sum, median, maximum and high outliers (above Q3 + 1.5 × IQR using medians of the two halves, at least four values). A zero cost without provider confirmation is missing, not free. Costs can be estimates. Findings are raw counts, not confirmed or unique fixes. No matching tasks or missing counts give a null total.
- Output contains timestamps and opaque identifiers, never paths, prompts, finding text or tool output. Treat the metadata as local; identifiers are stable, not anonymous.

### First request after a Review Checkpoint

Run `pnpm exec vitest run packages/supi-review/__tests__/integration/reviewer-context.test.ts -t 'preserves the provider prefix'` offline. The test stops Pi's Codex and Chat Completions adapters before transport. For both `continue` and `verify`, it compares the previous inspection's last request with the next inspection's first: identical tool declarations and the previous message sequence followed by new input. Previously the submission schema, round instructions and workspace path (including Pi's own `cwd` section) changed the prefix. The shared tool declaration costs more on fresh reviews; each round still validates its own narrower submission contract.

For saved deliveries, add `--retention` to the `--benchmark all` command below. In `retention[]`, compare `first.cacheRead` separately from `later.cacheRead` by round. Separate missing boundaries, provider/model changes (`previousProvider` and `previousModel` versus `provider` and `firstModel`) and time gaps (`gapMs`). Missing usage and `zeroOrMissingRead` do not prove misses. A positive read does not identify which bytes matched. Later hits can hide a cold first request.

Matching requests do not guarantee reuse. Compaction, recovery tools, capability changes and pre-upgrade checkpoints can change the prefix. Each Reviewer Session keeps its own Pi session ID, including Codex transport state and, when enabled, `prompt_cache_key`. [OpenAI routing and accounting](https://developers.openai.com/api/docs/guides/prompt-caching#prompt-cache-keys) vary by model; the public API does not guarantee Codex backend behavior. [Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#what-invalidates-the-cache) matches tools, system and messages in that order. Minimum lengths, cache breakpoints and expiry are provider-specific. Do not infer expiry from a timestamp gap alone or start a paid comparison without approval.

## Benchmark a fixed cohort

Use a dedicated local session directory for each controlled workload. Enable the pilot for task and batch timings and local reviewer replays for tool counts. Keep both inputs private and unchanged, including replays that would otherwise expire. Example (UTC, exclusive end):

```bash
node scripts/review-history.mjs --sessions-dir .scratch/sessions --audits-dir .scratch/audits --since 2026-12-20 --until 2026-12-22 --benchmark all > .scratch/inventory.json
jq -r '.ids[]' .scratch/inventory.json > .scratch/cohort.txt
node scripts/review-history.mjs --sessions-dir .scratch/sessions --audits-dir .scratch/audits --since 2026-12-20 --until 2026-12-22 --benchmark .scratch/cohort.txt
```

- Freeze the cohort before judging findings. Use `--sample` above to select **source changes**, not benchmark executions. Keep all planned attempts, including failures. Record repository, risk, revision, packet hash, criteria, tool access, model version, thinking, repetition, order and concurrency locally. Rotate model order. Separate unmatched conditions, follow-ups and protocol or packet experiments from baseline. Report planned runs without deliveries separately: the inventory sees only foreground results and complete background collections, not uncollected or partial-only batches.
- The file lists distinct delivery IDs (whitespace-separated). Only the first complete delivery counts, even across copied sessions. `unmatched` counts requested IDs absent from the window. Run separate cohorts per workload/model for batch comparisons. `batchMs` uses pilot execution IDs and excludes collection delay; `resultBytes` counts UTF-8 bytes of caller-visible text once per delivery, not structured details or spilled files.
- Task groups use resulting model, effective thinking and profile. Usage includes recovery; costs follow the inventory rules. `input` excludes cache reads and writes. `durationMs` uses pilot task observations, not the narrower replay `traceMs`. Recovery attempts come from the pilot or recorded submission recovery; absent evidence stays missing. Tool counts require replay messages matched by artifact ID, task ID and packet hash. Inspect long tails locally with the replay timeline; never discard slow or failed attempts.
- Each distribution reports observed and missing counts, median, nearest-rank P90, maximum, sum and high outliers. Compare paired changes, not raw finding counts. Blind model identities, verify findings against the frozen code, merge duplicate causes and check independently established blockers. Separate rejected from unassessed findings. Publish aggregates and limitations only, never IDs or replay contents.

### Reviewer packet overlap

Freeze initial change deliveries as in #909. Use the same session and audit directories for both steps. This reproduces the original window (UTC, exclusive end) on the original inputs:

```bash
window=(--since 2026-12-20 --until 2026-12-21T17:44:23Z)
node scripts/review-history.mjs "${window[@]}" > .scratch/history.json
jq -r '.reviews[] | select(.tasks | all(.mode=="change" and .round=="initial")) | .id' .scratch/history.json > .scratch/initial.txt
node scripts/review-history.mjs "${window[@]}" --benchmark .scratch/initial.txt --overlap
```

- The inventory selects deliveries by completed tasks. Benchmark groups include all tasks in selected deliveries. Only initial change tasks with known round enter `overlap`. Count missing or empty replays in `missingReplays / tasks`; missing outputs contribute no observations. `withCrossAxisMatches / reviews` includes single-axis and uncovered reviews in the denominator.
- Within each delivery (sorted by ID), compare successful top-level tool results with at least 100 UTF-16 code units after joining text blocks with a newline. Count characters once per occurrence. For N identical results on K distinct profiles (task ID if absent), `acrossAxes` counts K−1 copies and `sameAxis` N−K. Divide each by `characters.total` in the same category. Hash text independently of paths and tools. The global comparison also matches across categories.
- Matched `read` calls on CLAUDE.md or AGENTS.md count as `instructions`; other file reads as `source` (including docs). Everything else, including Bash and Orientation, counts as `other`. Nested calls are not visible separately. Custom instruction names, path aliases and absolute versus relative paths can skew attribution.
- For matched reads use the same formula per normalized path and line number, divided by `lines.total` (delivered line occurrences). Estimate from offset and returned text without Pi continuation notices, not requested limit. This includes exact matches; do not add the two measures. Path equality assumes stable workspace contents.
- Group reach is summed `instructions.reached / instructions.indexed`, undefined for zero indexed files. Debug events lack a delivery ID: require one event and one distinct delivery per session matching task ID, mode, model, status and total tokens. Missing or ambiguous observations stay separate. Bash mentions are heuristic and routes overlap. Reach measures neither comprehension nor embedded delivery.
- Compare packet bytes **per task** alongside tool characters, cache reads/writes, elapsed time and independently verified missed rules on matched targets. Do not equate repeated text with avoidable cost. Publish aggregates only.

## Usage

```bash
node scripts/review-pilot-report.mjs
node scripts/review-pilot-report.mjs --since 7d --output /tmp/review-pilot.json
node scripts/review-pilot-report.mjs --sessions-dir /path/to/sessions --since 2026-12-01 --until 2026-12-08
node scripts/review-pilot-report.mjs --help
```

- `--sessions-dir <path>`: session storage; default `PI_CODING_AGENT_SESSION_DIR`, then `<PI_CODING_AGENT_DIR or ~/.pi/agent>/sessions`.
- `--since <date|Nd>` / `--until <date>`: select Reviews by observed start time; `--since` is inclusive, `--until` is exclusive, and `Nd` means N days before now.
- `--output <path>`: also write the complete JSON report.

The console and JSON reports contain only aggregate counts, model IDs, profile names, opaque project keys and the fixed limits below. They never print finding text, prompts, absolute paths or conversation text. The script scans saved `.jsonl` session files recursively; file modification times do not exclude restored session files.

## Stored data and sources

The pilot appends compact custom entries to the owning Pi session branch: `supi-review-pilot` with kinds `review-start` at the observed start and `review-completion` at settlement, and `supi-review-feedback` for recorded assessments. A separate frozen entry records committed evidence before background collection. A measured Review also records role, workload, selected slots or attempted slot, session identity and comparison links. Settlement happens when every task is terminal, independently of collecting a Background Review. Turning the pilot off while a Review is running suppresses that Review's completion entry; its saved start remains and counts as a missing completion. Collecting a Background Review again writes no new completion, and identical feedback retries write no new entry. The entries contain no finding text, source code, repository paths, prompts, tool arguments or transcripts; the local project key is a short hash of the checkout path.

The report also reads branch links (`id`, `parentId`), collection markers and reviewer usage from saved `review_run` and `agent_result` results. It does not need replay files. Records are validated, filtered by Review start time, then deduplicated by Review ID across all scanned files. Coverage counts invalid records, duplicates skipped, records outside the window, completions without a recorded start, and divergent feedback histories. A recorded start without a completion counts as missing completion; the report never infers a failed Review or a duration.

## Session branches and feedback divergence

`review_feedback` accepts only a complete Review report on the owning session branch while Agent tools and the Review pilot are on. Otherwise it returns `unavailable`: disabled settings give `feedback-disabled`, a partial Background collection gives `report-incomplete`, a branch without a complete report for the Review gives `report-not-found`, and a report without the Review's pilot anchor or a changed owning session gives `ownership-changed`. A Background collection on such a branch still shows the report but omits the feedback request.

The report follows session tree links. Copied feedback records collapse, a history that is a prefix of a longer history does not compete with it, and unrelated branches stay isolated. When a Review or connected set of cross-linked Reviews has more than one unrelated maximal feedback history, the group counts once in `divergentFeedbackHistories` and its histories are never merged: the longest history with a valid assessment applies (ties: latest tip `recordedAt`, then canonical key). Corrections apply in branch order, and saved assessments with unknown findings or invalid duplicate links are skipped during the join.

## Metrics and denominators

| Metric | Definition |
| --- | --- |
| Review failure rate | Failed batches divided by all observed batch completions, including canceled Reviews. A completed batch can contain failed or timed-out Tasks. |
| Task failure rate | Failed Tasks divided by all observed Tasks, including canceled and timed-out Tasks. The CLI also shows failed and timed-out Tasks combined, e.g. `2/5` for one failure and one timeout among five Tasks. |
| Task outcomes | `clean`: completed with complete Criteria Coverage and `pass` verdict; `findings`: completed with complete Criteria Coverage and findings; `incomplete`: completed with incomplete Criteria Coverage or verdict; `failed`, `canceled`, `timeout` |
| Task runtime | Observed time from task start to terminal outcome, including recovery. Unobserved durations stay outside the sample. Each timing reports its sample count and median; P90 is the nearest-rank sample (`ceil(0.9 × n)`) |
| Review runtime | Whole-Review wall time from observed start through preparation to result availability, counted once per Review. It excludes collection delay, feedback and later fixes |
| Recovery incidence | Tasks with at least one recovery attempt divided by observed tasks, reported overall and per starting reviewer model. Attempt counts by kind (`fresh-inspection` or `submission-recovery`), model and outcome are separate from task counts. A recovered task's runtime includes recovery once |
| Comparison groups | Review role (unknown for legacy records), second opinion slot, reviewer model (the resulting model after a fresh-inspection fallback), effective thinking level, Review Profile (`(custom)` when none), Review Mode and recovery (`none` or `attempted`). Requested thinking levels, projects, deliveries, change sizes and assessing models stay as context beside each group |

Assessment counts cover original findings of completed Review Tasks in scope:

| Field | Definition |
| --- | --- |
| `reported` | Original findings of completed Review Tasks in scope |
| `confirmed`, `refuted`, `uncertain`, `unverified` | Recorded correctness of each assessed finding |
| `missing` | Findings without a recorded assessment; not a fifth judgment |
| `coverage` | Findings with a recorded assessment divided by `reported` |
| `decisive` | `confirmed` and `refuted` findings divided by `reported` |
| `confirmation rate` | `confirmed` divided by `confirmed` and `refuted` findings |

A zero denominator prints `unavailable (0/0)`, never 0% or 100%.

Observed usefulness counts distinct relevant problems:

- `hits` counts confirmed, currently relevant problems once per linked duplicate group within a Review, including duplicate links across Review Tasks. A duplicate group counts in every comparison group that holds one of its confirmed, currently relevant findings.
- Per-Review yield uses only eligible Reviews as its denominator: the Review completed, has at least one task, every task completed with complete Criteria Coverage and recorded findings, and every finding has known usefulness. A clean complete Review contributes zero hits. Usefulness is known for `refuted` and for `confirmed` with `relevant` or `no-longer-applicable`; it is unknown for `uncertain`, `unverified` and `confirmed` with `unknown` relevance.
- Reviews excluded from the yield denominator are counted once under the first applicable reason: `missingCompletion` (recorded start without completion), `incompleteResults` (completion, task status, Criteria Coverage or findings incomplete), `unassessed` (findings but no assessment), `partiallyAssessed` (some findings unassessed), `unknownUsefulness` (all findings assessed, at least one usefulness unknown).
- A comparison group's yield divides its hits by eligible Reviews that include tasks in that group.

Example: Standards and States each confirm the same relevant defect, and Standards also reports a refuted finding. With all three assessed, the confirmation rate is 2/3 and the Review has one distinct relevant problem. A second complete, clean Review makes the yield one problem over two Reviews without changing 2/3. An unassessed Review with findings lowers assessment coverage, not the confirmation rate.

## Second opinions

With the pilot on, include `secondOpinions` in each fresh background `review_run` for a committed change with full `from` and `to` hashes. Select all locally available, authorized slots unless the user explicitly directs otherwise. Each slot is a separate, potentially billable Review, even on a small change. See [Additional reviewers](../../packages/supi-review/README.md#additional-reviewers) for provider permissions and limits.

- `secondOpinions.slots` lists one or more distinct positive slot numbers. Disabling slot 2 does not renumber slot 3. The agent writes one nonempty inline change assignment in `secondOpinions.instructions` and can supply `secondOpinions.sources` in the same format as task sources. All slots share that assignment and those sources, without a profile. Primary tasks stay unchanged.
- The tool checks all slots before starting the primary. After recording the primary start it attempts the extras in parallel and returns after the start attempts. On a slot error or cancellation, keep every started batch. Collect each separately and submit feedback per complete Review with findings. Do not wait for extras to act on the primary.
- Never combine `secondOpinions` with `selectedSlots`, `additionalReviewer` or `primaryExecutionId`. The legacy `selectedSlots` input records selection only; use `selectedSlots: []` for a deliberate skip. Use `additionalReviewer` separately for an explicitly requested standalone launch (also available with the pilot off) or for a fresh single-slot retry linked by `primaryExecutionId` to the measured primary when no resume is available. If an interrupted slot returns a `resumeId`, use `tasks: [{ resume: { resumeId } }]` alone to keep its evidence and link.

Use `selection` in the JSON report to separate opportunities, decisions and attempts:

- `changes` counts distinct eligible changes by project, committed endpoints and diff hash. Selected, completed and assessed count changes reaching each stage with at least one extra. Repeating the same Review can add attempts without adding changes.
- `primaries` counts fresh committed change Reviews. A nonempty `selectedSlots` or linked attempt counts as selected. An explicit empty list with no attempt means skipped; omission without attempts means unknown. Working trees, state-only Reviews, follow-ups, Fix Verifications, unpaired extras and unknown eligibility appear separately under `excluded`.
- `additional` counts attempts, including failed launches before a Reviewer Session starts. Completion, coverage and assessment are separate. A complete clean report needs no assessment. Unknown or uncertain judgments are not decisive.
- `reminders` includes standalone and paired second opinions. It counts only measured sessions with a completion record, not older records or failed launches without a session. Delivery means Pi inserted the reminder into the conversation, not just that it was queued. `withoutDelivery` separates completed sessions (including early submissions) from timeouts, failures and cancellations. It does not imply a reminder was due. Remaining time is the slot budget left at insertion, in milliseconds. The submission rate divides completed tasks after delivery by delivered reminders, including timeouts in the denominator. This measures sequence, not causation. A resumed run is a new attempt.
- `reminders.singleCharacterSummaries` counts trimmed summaries with exactly one Unicode code point among measured second-opinion summaries, with or without a reminder. This is a diagnostic for possible truncation, not a quality score. No summary text is saved in pilot records.

Pair by the primary execution ID on the owning session branch, not by matching text, times or patches. Each extra uses the same project, full commit IDs and frozen diff hash. Link a verified duplicate by task ID and zero-based finding position; add `duplicateOf.executionId` for another complete report in the comparison. A later correction can link in either direction. Invalid links, including cycles, do not erase other valid assessments.

### Reading comparisons

`selection.comparisons.reviewers` separates slots by model, assignment, primary team and participating slots. A usable pair needs complete coverage and decisive judgments (confirmed or refuted) on both sides. Count confirmed causes against the frozen change even when no longer applicable. The within-Review usefulness metric above still requires current relevance.

- **Additional**: a confirmed cause the primary team did not report. A usable pair still counts if another slot failed.
- **Exclusive**: an additional cause no other participating slot reported. This and the distinct group total require complete evidence for all selected and attempted slots on one branch. Check `samples`, `exclusiveSamples`, incomplete groups, excluded pairs and absent slots. Missing evidence is not a zero.
- If two extras confirm the same cause absent from the primary, each adds one, neither has an exclusive cause, and the group adds one. A blocking cause counts once, not as a prevented incident.

### Usage and cost

Saved task results contribute usage once per execution and task, including recovery. Token categories and cost show observed and missing counts. No completion means exclusion, not free work. A zero price needs provider confirmation; positive prices can be estimates. Older aggregates and auxiliary calls combined in one codemode result can conceal unpriced calls.

Cost per additional cause divides extra reviewer cost by distinct additional causes in the same usable cohort, including clean runs. It is unavailable with missing prices or no additional causes. Excluded pair costs appear separately. Primary costs and the containing agent's verification and feedback work are not part of this ratio.

## Interpretation limits

Every report includes these caveats, summarized here:

- No recall: defects the Reviewers did not report are not observed.
- No objective accuracy: parent confirmation and relevance are the containing Agent's judgments, not ground truth. The Agent may have written the code and may be biased.
- No controlled comparison: user instructions, provider permissions and local model availability can change which slots run. Primary teams can split profiles across tasks; each extra gets one inline task, no web or codemode tools and no fresh inspection retry. Only a submission guard interruption permits submission-only recovery, potentially with the configured recovery model. Projects, modes, thinking levels, change sizes and verification policies also differ.
- Divergent feedback histories are never merged (see [Session branches and feedback divergence](#session-branches-and-feedback-divergence)).

Missing completions, missing assessments, task failures and unknown relevance remain visible gaps; they are not zero latency, clean passes or negative judgments. The report does not rank models on one score or run additional reviewers.
