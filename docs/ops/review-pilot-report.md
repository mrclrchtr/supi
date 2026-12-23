# Review pilot report

`scripts/review-pilot-report.mjs` compares reviewer models from opt-in Review pilot measurements and Finding Assessments in saved local Pi session files. It is part of the SuPi repository, not the installed package. It is read-only and aggregate, and needs neither **Debug** nor **Local reviewer replay**. Enable the pilot with **Review pilot** as described in the [supi-review README](../../packages/supi-review/README.md#review-pilot).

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

The pilot appends compact custom entries to the owning Pi session branch: `supi-review-pilot` with kinds `review-start` at the observed start and `review-completion` at settlement, and `supi-review-feedback` for recorded assessments. Settlement happens when every task is terminal, independently of collecting a Background Review. Turning the pilot off while a Review is running suppresses that Review's completion entry; its saved start remains and counts as a missing completion. Collecting a Background Review again writes no new completion, and identical feedback retries write no new entry. The entries contain no finding text, source code, repository paths, prompts, tool arguments or transcripts; the local project key is a short hash of the checkout path.

The report reads only branch links (`id`, `parentId`) and these entry types from each scanned session file. Records are validated, filtered by Review start time, then deduplicated by Review ID across all scanned files. Coverage counts invalid records, duplicates skipped, records outside the window, completions without a recorded start, and divergent feedback histories. A recorded start without a completion counts as missing completion; the report never infers a failed Review or a duration.

## Session branches and feedback divergence

`review_feedback` accepts only a complete Review report on the owning session branch while Agent tools and the Review pilot are on. Otherwise it returns `unavailable`: disabled settings give `feedback-disabled`, a partial Background collection gives `report-incomplete`, a branch without a complete report for the Review gives `report-not-found`, and a report without the Review's pilot anchor or a changed owning session gives `ownership-changed`. A Background collection on such a branch still shows the report but omits the feedback request.

The report follows session tree links. Copied feedback records collapse, a history that is a prefix of a longer history does not compete with it, and unrelated branches stay isolated. When a Review has more than one unrelated maximal feedback history, the Review counts in `divergentFeedbackHistories` and its histories are never merged: the longest history with a valid assessment applies (ties: latest tip `recordedAt`, then canonical key). Corrections apply in branch order, and saved assessments with unknown findings or invalid duplicate links are skipped during the join.

## Metrics and denominators

| Metric | Definition |
| --- | --- |
| Review failure rate | Failed completions divided by all observed completions, including canceled Reviews |
| Task failure rate | Failed Tasks divided by all observed Tasks, including canceled and timed-out Tasks |
| Task outcomes | `clean`: completed with complete Criteria Coverage and `pass` verdict; `findings`: completed with complete Criteria Coverage and findings; `incomplete`: completed with incomplete Criteria Coverage or verdict; `failed`, `canceled`, `timeout` |
| Task runtime | Observed time from task start to terminal outcome, including recovery. Unobserved durations stay outside the sample. Each timing reports its sample count and median; P90 is the nearest-rank sample (`ceil(0.9 × n)`) |
| Review runtime | Whole-Review wall time from observed start through preparation to result availability, counted once per Review. It excludes collection delay, feedback and later fixes |
| Recovery incidence | Tasks with at least one recovery attempt divided by observed tasks, reported overall and per starting reviewer model. Attempt counts by kind (`fresh-inspection` or `submission-recovery`), model and outcome are separate from task counts. A recovered task's runtime includes recovery once |
| Comparison groups | Reviewer model (the resulting model after a fresh-inspection fallback), effective thinking level, Review Profile (`(custom)` when none), Review Mode and recovery (`none` or `attempted`). Requested thinking levels, projects, deliveries, change sizes and assessing models stay as context beside each group |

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

## Interpretation limits

The report prints these limits with every result:

- No recall: defects the Reviewers did not report are not observed.
- No objective accuracy: parent confirmation and relevance are the containing Agent's judgments, not ground truth. The Agent may have written the code and may be biased.
- No controlled comparison: projects, profiles, modes, thinking levels, change sizes and verification policies differ between Reviews.
- Divergent feedback histories are never merged (see [Session branches and feedback divergence](#session-branches-and-feedback-divergence)).

Missing completions, missing assessments, task failures and unknown relevance remain visible gaps; they are not zero latency, clean passes or negative judgments. The report does not rank models on one score or run additional reviewers.
