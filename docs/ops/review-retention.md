# Full review history costs (#963)

**No reliable cost-based routing rule.** In the [matched experiment](#matched-experiment-after-968), `continue` was faster in every pair but cheaper in only half. Preserve history when explicit reconciliation matters; do not infer savings from smaller caller arguments. The historical tasks below are not matched controls. Obtain fresh provider, model, thinking, repetition, timing and budget approval before any further paid comparison. No automatic retries. Keep mandatory integration reviews independent and complete.

## Offline reproduction

```sh
mkdir -p .scratch
node scripts/review-history.mjs --benchmark all --retention \
  --since 2026-01-01 --until 2026-12-28T23:17:00Z > .scratch/963.json
jq '.retention | group_by(.round) | map({round:.[0].round, tasks:length,
  positive:map(select(.first.cacheRead > 0))|length,
  ambiguous:map(select(.first.zeroOrMissingRead))|length})' .scratch/963.json
pnpm exec vitest run scripts/__tests__/review-history.test.mjs scripts/__tests__/fix-verification-*.test.mjs
```

- Use `--sessions-dir` and `--audits-dir` for an alternate local corpus. Keep rows private. Publish only aggregates. Results depend on available sessions and expiring replays, not just the date range.
- `argumentBytes` counts serialized caller arguments once per matched foreground delivery. `groups` splits tasks by round, profile, reported model, thinking and first request provider/model. `retention` contains individual observations. A historical `initial` is not a matched `fresh` control. Do not mix `verify` (partial) with full verdicts.
- Follow checkpoint IDs across deliveries, including ancestors outside the filter. Pi's `buildContextEntries` and `buildSessionContext` select the active branch of each delta. Exclude broken or ambiguous boundaries rather than treating missing evidence as zero. `retainedBytes` sums serialized ancestor message arrays; `newUserBytes` counts new user content including instructions; `packetBytes` measures an available replay packet. These overlap and are neither wire bytes nor token usage. The packet is not exclusively new source code. `changedReadBytes` counts UTF-8 bytes of recognized read output with a path matching the current snapshot's changed paths, including rereads. Missing inventory is unknown. This excludes inline diffs, absolute paths that do not match, other tools and unchanged dependencies. It measures exposure, not novel information.
- `reads` counts successful `read` outputs recognized by the existing overlap parser (at least 100 characters). `repeatedReads` counts those with identical text in an ancestor. This misses partial overlaps and other tools. Rechecking identical output can be necessary; a cache read does not prove a redundant file read.
- `first` and `later` use assistant usage in the current delta only. `gapMs` is the difference between the last predecessor and first current assistant message timestamps, not observed cache age. `previousTokens` is the preceding request's reported total including output, not a measure of eligible prefix length. Exclude absent or all-zero usage. Missing component counters make the corresponding subtotal unknown. Pi can normalize missing cache counters to zero (`pi-ai` Responses adapter). Zero reads on otherwise nonempty usage are flagged `zeroOrMissingRead`; any ambiguous zero read, write or cost makes that field's request subtotal unknown. Resumed tasks form separate groups and skip transition metrics because their delta can include interrupted attempts. Empty escalation links bridge matching leaves without contributing requests. Duplicate collections can supply missing checkpoints for the same execution and task without moving the first delivery. Task totals come from delivered results, not sums of checkpoint counters. Do not add them together.

## Local baseline (UTC, exclusive end above)

1,141 deliveries; 838 matched argument sizes (median 2,166 bytes). Of 2,280 tasks, 663 were initial, 64 continued, 109 partial and 1,444 had unknown round. Missing replays: 39/64 continuations, 11/109 partial. Disabled, expired and otherwise unavailable artifacts cannot reliably be distinguished.

| Round | Zero or missing / nonempty usage | ≤5 min | >5–30 min | >30 min | Positive reads ≥ half previous total |
| --- | ---: | ---: | ---: | ---: | ---: |
| continue | 52/63 | 33/35 | 15/22 | 4/6 | 0/11 |
| verify | 58/109 | 28/60 | 18/37 | 12/12 | 0/51 |

One continuation lacked usable first usage. For unchanged provider and model, 49/60 continuations had zero or unavailable first reads. Across providers, ambiguous first reads were 14/24 (`claude-code`), 3/3 (`openai-codex`) and 35/36 (`opencode-go`). Do not attribute this multi-provider sample to Codex alone.

Continuation medians: retained history 411,964 bytes and new user content 29,500.5 bytes (64); replay packet 25,985 bytes and recorded duration 35,683 ms (25); first fresh input 74,829 and positive first cache reads 9,170 (11); later cache reads 374,300.5 (54 complete positive subtotals). Changed-path read output: 7,754.5 bytes (64). These are different subsets; do not subtract their medians. Identical historical read outputs: 7/278 for `continue`, 4/399 for `verify`.

### Delivered full continuation totals

| Axis | Tasks | Input | Cache reads | Observed writes (tasks) | Output | Estimated USD (priced tasks) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| standards | 20 | 3,336,607 | 59,617,791 | 1,854,616 (7) | 278,363 | 21.28 (12) |
| spec | 16 | 2,338,591 | 48,456,759 | 1,813,723 (7) | 211,655 | 16.74 (10) |
| states | 15 | 3,686,100 | 81,336,413 | 1,186,356 (5) | 370,847 | 12.29 (8) |
| no profile | 13 | 623,009 | 2,610,597 | 369,259 (5) | 38,013 | 3.07 (5) |

Mixed models, unequal tasks and partial pricing: not subscription charges or comparative savings. No independent quality labels for historical tasks. The [#955 example](https://github.com/mrclrchtr/supi/issues/955#issuecomment-8154288620) used different predecessors and cannot establish a history advantage.

### Mechanisms to isolate

In this pre-#968 baseline, follow-up instructions, reconciliation and the frozen workspace path changed the system prompt. Submission schemas also varied by round. [Offline request comparisons](review-pilot-report.md#first-request-after-a-review-checkpoint) now cover the shared tool declaration and the separate round message. Pi still creates a fresh session ID that its Codex adapter can pass as `prompt_cache_key`. The historical counters cannot establish whether prefix changes, routing, expiry or missing usage explain a given observation.

## Matched experiment after #968

Revision `cbbd98385`, including [#968](https://github.com/mrclrchtr/supi/issues/968). Two authorized repetitions with `openai-codex/gpt-6.2-sol`, high thinking. A local driver called `prepareRetention` and `runPairs` with the same fixture and settings for both strategies. No bootstrap, pilot, additional reviewers, web, codemode, audit or recovery model. No benchmark retries, no reported submission recovery, no failed or blocked tasks. Provider-internal retries unknown. All 30 tasks completed; `summarizeRetention` matched 12/12 pairs. No `verify` runs.

Each repetition ran standards, spec, states sequentially. Per axis: one successful predecessor, then local and dependency sibling targets, each from that predecessor. First repetition: fresh first for local, continue first for dependency; reversed in the second. Same base, target, profile, tools and original decision per pair; fresh got the compact handoff described below. No cache reset or added delay. Gaps from the last predecessor assistant timestamp: 12.7–111.8 s for continue, 11.3–131.9 s for fresh. Alternation balances order, not elapsed time or cache state.

### Delivered usage

Totals per axis and strategy across both repetitions and both scenarios. Cache writes **unknown throughout** (zero or unavailable). USD are Pi estimates, not charges. Durations sum foreground execution times, not setup or grading.

| Axis | Strategy | Tasks | Input | Cache reads | Output | USD | Seconds |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| standards | continue | 4 | 39,789 | 122,346 | 3,224 | 0.12405 | 84.5 |
| standards | fresh | 4 | 29,062 | 102,667 | 5,012 | 0.11851 | 126.7 |
| spec | continue | 4 | 35,270 | 108,181 | 3,984 | 0.12120 | 102.1 |
| spec | fresh | 4 | 27,019 | 137,768 | 5,345 | 0.12126 | 148.5 |
| states | continue | 4 | 37,556 | 95,520 | 3,751 | 0.12217 | 91.4 |
| states | fresh | 4 | 27,009 | 134,305 | 7,585 | 0.14330 | 183.4 |
| All | continue | 12 | 112,615 | 326,047 | 10,959 | 0.36742 | 278.0 |
| All | fresh | 12 | 83,090 | 374,740 | 17,942 | 0.38307 | 458.6 |
| Shared | initial | 6 | 36,031 | 106,271 | 4,628 | 0.12897 | 121.0 |

- Caller arguments: 2,784 vs 23,378 bytes (continue vs fresh). First-request input: 100,761 vs 58,969 tokens. Continue used more total fresh input in 10/12 pairs. Both strategies produced 60 recognized read outputs; 30 continue outputs matched predecessor text. Fresh had no inherited transcript to compare against.
- First cache reads were positive in 3/12 continue and 4/12 fresh tasks, exactly 2,816 tokens each. Others were zero or unavailable. Later requests accounted for 317,599 vs 363,476 reported reads. Stable serialized prefixes do not establish provider reuse of the inherited history. No causal before/after comparison with the historical cohort.
- Continue was cheaper in 2/6 local pairs ($0.16550 vs $0.18324 total) and 4/6 dependency pairs ($0.20193 vs $0.19983). Excluding just the first local states pair, the overall comparison flips to $0.34404 vs $0.32935. Keep that pair in the primary result. Continue was faster in 12/12 pairs; this small fixture and a single model do not establish a general latency or cost advantage.

### Behavioral grading

All six predecessors reported all three seeded blockers. Every axis in both repetitions and both strategies detected the changed dependency's trimming and its downstream display effect (6/6 per strategy, one defect per task). No observed reversal of the whitespace decision. Continue reconciled all 36 prior references, with no unverified entries; fresh had no structured reconciliation obligation. No output establishes whether a silent reviewer remembered a decision.

All six local continuations and five local fresh reviews passed. The first fresh states review raised two blocking effects of one additional edge case: `[, item]` changes from a dense one-row result with `filter` to a leading hole with `slice`, also visible in display. Reproduced locally; whether sparse arrays are in contract is unspecified. It also correctly noted an unchanged, nonblocking integer precision issue (`MAX_SAFE_INTEGER + 2 - MAX_SAFE_INTEGER` yields 1). No confirmed false positives; the sparse-array severity remains unresolved. Do not equate agreement with the seeded verdict to exhaustive quality or penalize a defensible extra observation.

## Offline paired rehearsal

```sh
pnpm exec jiti scripts/__tests__/helpers/fix-verification-runner.mjs --retention > .scratch/rehearsal.jsonl
node --input-type=module -e '
  import {readFileSync} from "node:fs";
  import {summarizeRetention} from "./scripts/fix-verification-report.mjs";
  const rows = readFileSync(0,"utf8").trim().split("\n").map(JSON.parse);
  console.log(JSON.stringify(summarizeRetention(rows), null, 2));
' < .scratch/rehearsal.jsonl
```

Scripted responses only. Never use their usage, timing or quality as model evidence. The existing [verification benchmark](fix-verification-benchmark.md) live command is **not** a history comparison.

- Expect 15 rows: one initial review and two pairs per axis (`standards`, `spec`, `states`). Both sibling targets use the same base and successful initial task per axis. Compare full `fresh` and full `continue` only. Alternate order by scenario and repetition; record start gaps separately. Exclude missing arms, failures, incomplete verdicts and model/target mismatches. Inspect predecessor validity before drawing conclusions.
- The initial shared decision preserves customer whitespace. Fresh starts empty with that decision and each prior finding's reference, location, title and up to 500 description characters. No predecessor tools or transcript. Continue restores the checkpoint and must reconcile prior findings. That protocol overhead is part of the strategy, not an isolated history-byte effect.
- Independent key: initial has `row-limit`, `missing-name`, `display-placeholder`; `local` fixes all three; `dependency` also changes `catalog.mjs` so `labelFor` trims names (`name-whitespace`, including its display effect). The fixture probes both entry points. Its small size cannot establish a large-history break-even point.
- Pass human assessments as `summarizeRetention(rows, assessments)` using the [finding format](fix-verification-benchmark.md#independent-grading-key). Grade prior issue handling by behavior, not a required fresh reconciliation field. Add `decisionPreserved` and `dependencyExamined` booleans only with evidence; leave unknown judgments absent. Check the dependency's effect through summary and display, false positives and missed blockers. `matched` describes technical pairing only, not a passing grade.
