# Full review history costs (#963)

**No routing rule yet.** The historical tasks are not matched pairs. They show little reported cache reuse at the transition, not whether history improves defect detection. Wait for [#968](https://github.com/mrclrchtr/supi/issues/968) and explicit provider, model, thinking, repetition, timing and budget approval before a paid comparison. No automatic retries. Keep mandatory integration reviews independent and complete.

## Offline reproduction

```sh
mkdir -p .scratch
node scripts/review-history.mjs --benchmark all --retention \
  --since 2026-01-01 --until 2026-12-28T23:17:00Z > .scratch/963.json
jq '.retention | group_by(.round) | map({round:.[0].round, tasks:length,
  measured:map(select(.first.cacheRead != null))|length,
  zero:map(select(.first.cacheRead == 0))|length})' .scratch/963.json
pnpm exec vitest run scripts/__tests__/review-history.test.mjs scripts/__tests__/fix-verification-*.test.mjs
```

- Use `--sessions-dir` and `--audits-dir` for an alternate local corpus. Keep rows private. Publish only aggregates. Results depend on available sessions and expiring replays, not just the date range.
- `argumentBytes` counts serialized caller arguments once per matched foreground delivery. `groups` splits tasks by round, profile, reported model, thinking and first request provider/model. `retention` contains individual observations. A historical `initial` is not a matched `fresh` control. Do not mix `verify` (partial) with full verdicts.
- Follow checkpoint IDs across deliveries, including ancestors outside the filter. Pi's `buildContextEntries` and `buildSessionContext` select the active branch of each delta. Exclude broken or ambiguous boundaries rather than treating missing evidence as zero. `retainedBytes` sums serialized ancestor message arrays; `newUserBytes` counts new user content including instructions; `packetBytes` measures an available replay packet. These overlap and are neither wire bytes nor token usage. The packet is not exclusively new source code.
- `reads` counts successful `read` outputs recognized by the existing overlap parser (at least 100 characters). `repeatedReads` counts those with identical text in an ancestor. This misses partial overlaps and other tools. Rechecking identical output can be necessary; a cache read does not prove a redundant file read.
- `first` and `later` use assistant usage in the current delta only. `gapMs` is the difference between the last predecessor and first current assistant message timestamps, not observed cache age. `previousTokens` is the preceding request's reported total including output, not a measure of eligible prefix length. Exclude absent or all-zero usage. Missing component counters make the corresponding subtotal unknown. Zero writes and zero estimated request costs are ambiguous. Task totals come from delivered results, not sums of checkpoint counters. Do not add them together.

## Local baseline (UTC, exclusive end above)

1,141 deliveries; 838 matched argument sizes (median 2,166 bytes). Of 2,280 tasks, 663 were initial, 64 continued, 109 partial and 1,444 had unknown round. Missing replays: 39/64 continuations, 11/109 partial. Disabled, expired and otherwise unavailable artifacts cannot reliably be distinguished.

| Round | First read = 0 / measurable | ≤5 min | >5–30 min | >30 min | First reads ≥ half previous total |
| --- | ---: | ---: | ---: | ---: | ---: |
| continue | 52/63 | 33/35 | 15/22 | 4/6 | 0/63 |
| verify | 58/109 | 28/60 | 18/37 | 12/12 | 0/109 |

One continuation lacked usable first usage. For unchanged provider and model, 49/60 continuations reported zero first reads. Across providers, first-read zeros were 14/24 (`claude-code`), 3/3 (`openai-codex`) and 35/36 (`opencode-go`). Do not attribute this multi-provider sample to Codex alone.

Continuation medians: retained history 411,964 bytes and new user content 29,500.5 bytes (64); replay packet 25,985 bytes and recorded duration 35,683 ms (25); first fresh input 74,829 and first cache reads 0 (63); later cache reads 382,376 (59 measurable subtotals). Identical historical read outputs: 7/278 for `continue`, 4/399 for `verify`.

### Delivered full continuation totals

| Axis | Tasks | Input | Cache reads | Observed writes (tasks) | Output | Estimated USD (priced tasks) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| standards | 20 | 3,336,607 | 59,617,791 | 1,854,616 (7) | 278,363 | 21.28 (12) |
| spec | 16 | 2,338,591 | 48,456,759 | 1,813,723 (7) | 211,655 | 16.74 (10) |
| states | 15 | 3,686,100 | 81,336,413 | 1,186,356 (5) | 370,847 | 12.29 (8) |
| no profile | 13 | 623,009 | 2,610,597 | 369,259 (5) | 38,013 | 3.07 (5) |

Mixed models, unequal tasks and partial pricing: not subscription charges or comparative savings. No independent quality labels for historical tasks. The [#955 example](https://github.com/mrclrchtr/supi/issues/955#issuecomment-8154288620) used different predecessors and cannot establish a history advantage.

### Mechanisms to isolate

`reviewerProtocolPrompt` changes follow-up and reconciliation text and includes a frozen workspace path. `createAgentRunSessionManager` restores entries without the old session ID; Pi creates a new ID and its Codex adapter can pass that as `prompt_cache_key`. Provider transformations, tools, prefix matching, routing and lifetime can also matter. See [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) for model-specific behavior. No captured wire comparison or causal experiment here.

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
