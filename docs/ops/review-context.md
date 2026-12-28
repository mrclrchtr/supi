# Coordinator context across reviews

[Question #964](https://github.com/mrclrchtr/supi/issues/964) · [Fixed changes, targets and grading in #955](https://github.com/mrclrchtr/supi/issues/955#issuecomment-8154288620)

**Recommendation: investigate batching independent reads first, not removing review evidence.** The current coordinator made 24 requests containing reads versus 10 historically, despite only four more read calls. In A2, A3, B1 and I1 the current parent read `SPEC.md` and then `AGENTS.md` in consecutive solo turns. Both paths were in the prompt. Pairing these eight calls as in A1 could remove at most four turns, not the entire 17-turn gap. The other 14 solo reads were five skill, four follow-up and five report reads; assume no savings there. Keep sequential decisions sequential: read the skill before choosing a follow-up, resolve the base before diffing, and wait for a delivery before reading its report. No causal savings estimate or production change follows from one pair.

## Fixed changes

One persistent parent per arm, `openai-codex/gpt-6.2-sol`, high, foreground Standards/Spec/States. Current ran first, then historical, after the build experiment. No cache reset; possible setup warming. First cache read 0 current, 3,584 historical. No branches, context edits, compactions or cache writes. Parent assistant usage only; reviewer usage stays in #955. Each new user request starts a phase. Input size is Pi fresh input + cache read + cache write **on that request**, excluding its output. Delta is last minus first within the phase, not including the transition to the next prompt.

| Target | Arm | Request input, first → last | Delta | Turns | Fresh | Cache read | Output |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A1 initial | Historical | 5,530 → 12,834 | 7,304 | 8 | 9,271 | 61,949 | 2,012 |
| | Current | 5,530 → 13,773 | 8,243 | 9 | 13,797 | 70,312 | 2,044 |
| A2 correction | Historical, rejected | 13,490 → 17,127 | 3,637 | 4 | 4,305 | 58,602 | 1,664 |
| | Current | 14,561 → 24,439 | 9,878 | 9 | 10,693 | 164,141 | 1,661 |
| A3 dependency | Historical | 17,637 → 24,328 | 6,691 | 5 | 7,216 | 98,519 | 1,681 |
| | Current | 25,097 → 34,416 | 9,319 | 9 | 10,004 | 260,177 | 1,368 |
| B1 ticket | Historical | 24,883 → 31,956 | 7,073 | 5 | 7,643 | 133,959 | 1,680 |
| | Current | 35,017 → 44,323 | 9,306 | 9 | 9,934 | 346,261 | 1,926 |
| I1 integration | Historical | 32,731 → 41,629 | 8,898 | 6 | 9,691 | 211,874 | 2,340 |
| | Current | 45,094 → 56,226 | 11,132 | 9 | 11,930 | 441,468 | 2,280 |

| Parent | Turns | Fresh / cache read / output | Per completed target | Per turn |
| --- | ---: | ---: | ---: | ---: |
| Historical | 28 | 38,126 / 564,903 / 9,377 | 9,532 / 141,226 / 2,344 | 1,362 / 20,175 / 335 |
| Current | 45 | 56,358 / 1,282,359 / 9,279 | 11,272 / 256,472 / 1,856 | 1,252 / 28,497 / 206 |

Historical totals include rejected A2 work divided across four completions, not five. A2 supplied no findings. A3 started fresh historically but continued three conversations currently. Historical working-tree targets and current pinned targets share prepared changes, not identical histories. Do not compare cache totals from A3 onward as matched costs. Final request input grew 35%; lower fresh per turn does not imply less context. [Prefix reuse](https://developers.openai.com/api/docs/guides/prompt-caching) repeatedly counts old content across turns. Pi estimated fresh/read USD equivalents of 0.076/0.056 versus 0.113/0.128, not invoices.

## Ranked sources in the fixed pair

Ranked by current observed text volume, **not** avoidable tokens. UTF-8 bytes of tool-result text except serialized review arguments. Subsets overlap; no conversion to tokens. These are selected sources, not a reconstruction of the wire payload.

| Source | Historical | Current | Interpretation |
| --- | ---: | ---: | --- |
| Instructions | 35,910 | 83,719 | All five prompts explicitly requested the skill. Five reads of 5,804 → 9,661 bytes, plus four current 7,131-byte follow-up reads. Required project files: 1,378 per phase × five = 6,890 per arm. Four repeat pairs account for 5,512 of that total. |
| Review results | 52,541 | 69,457 | Inline 19,976 → 26,283, full reports 32,565 → 43,174. Four versus five deliveries. Excludes the rejected result. |
| Git-related Bash output | 12,436 | 15,583 | Four versus two repeated command strings. Same command does not mean same revision or output. Mixed shell commands include other output. |
| Review arguments | 10,905 | 7,313 | Less setup text does not imply cheaper child work. No implementation handoffs in these fixed runs. |

- Identical visible rereads: 28,728 → 65,549 bytes. Skill 23,216 → 38,644; follow-up 0 → 21,393; project files 5,512 each. The current skill requires follow-up guidance before repeated reviews; even fresh B1 and I1 loaded it. This is a protocol effect, not proof of waste.
- Direct report reads repeated 7,916 → 11,667 bytes of inline lines. This is a separate candidate, not an instruction repeat. Preserve original findings, applicability rationale and checks tied to a revision. A3 needed evidence about the new `voided` producer and retained `cancelled` behavior; I1 needed the combined diff and all three axes. Do not replace these with a final grouped reply or treat a failed call as a pass.
- Read calls 22 → 26; turns with just one read and no other tool 4 → 22. Extra turns and extra content both matter. A2 differed by five turns, including an extra delivery in the current arm. Only the scheduling of independent reads is clearly avoidable; the need for repeated arguments, Git output and shared report text depends on what changed.

## Cross-project check

All local projects, entries before 2026-12-28 17:00 UTC. Aggregate only. Require two distinct deliveries with every requested task completed, not necessarily different tickets. Of 244 files with at least two delivery records, eight lacked two complete deliveries and one overlapping history was excluded. This conservative whole-file rule also omitted 123 assistant entries and four delivery IDs not seen in earlier retained files; the cohort is not a census of all work. The 235 retained files include 37 with compaction, 105 with branches and 114 with neither. Count parent assistant messages across branches in retained files, not one synthetic conversation. Exclude child, tool-result, compaction, branch-summary and separate usage records. Seven files recorded multiple provider/model pairs and 77 multiple thinking levels; all had model and thinking records. These are session-level indicators, not per-turn settings. Older tool versions and different models, cache conditions and work outside reviews confound comparisons.

| Whole sessions | Count | Median turns (p90) | Median fresh | Median cache reads | Multiple skill attempts |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 235 | 118 (279) | 85,795 | 12,515,456 | 72 |
| Neither branch nor compaction | 114 | 86 (168) | 110,441 | 6,212,881 | 39 |
| Two completed deliveries | 125 | 101 (248) | 63,966 | 8,298,780 | 26 |
| Three or more | 110 | 153 (361) | 142,584 | 16,917,124 | 46 |

- 36,850 parent turns (215 aborted/error entries excluded, zero additional zero-input entries, no missing usage or cost fields); 811 complete deliveries, 59 incomplete deliveries, 95 `review_run` errors without delivery. Launches without results are unknown. Fresh / cache read / cache write / output: 39,538,553 / 5,581,975,306 / 51,278,359 / 19,803,098. Per completion: 48,753 / 6,882,830 / 63,229 / 24,418; per turn: 1,073 / 151,478 / 1,392 / 537. Whole-session ratios are not review-only costs.
- 6,824,801 inline review bytes (including 34,683 from repeated collections, counted once for completion). Five partial collections added 5,173 separate bytes; no failed collections. 5,200,433 Git-related bytes, 2,880,242 other agent result/launch bytes (handoff proxy), 1,494,460 delegation argument bytes and 2,093,233 review argument bytes. Prior decisions can appear in any of these; their unique contribution is unknown. Repeated Git strings in 39 sessions. No automatic preflight removal.
- 1,177 solo read turns in 212 sessions. Independence is unknown. Of 2,613 direct and 16,115 nested reads, 30 attempts lacked usable paths. 412 skill attempts in 201 sessions; only two sessions attempted follow-up guidance multiple times. No confirmed identical direct skill reread. Nested calls can read sections, edit the skill itself or return filtered output. Do not extrapolate #955's repeated bytes.
- 114 deliveries offered files in 22 sessions; 131 matching read attempts. Only 17 successful direct reads matched visible reports, with 1,088 shared bytes in two sessions. Nested result overlap is unknown. This limits the case for changing report delivery.

## Reproduction and limits

```sh
node scripts/review-context.mjs /private/path/parent.jsonl
node scripts/review-context.mjs ~/.pi/agent/sessions 2026-12-28T17:00:00Z
```

- Single file: numeric phases and totals in log order. Directory: aggregate only, nearest-rank percentiles. Use a private snapshot; subsequent deletion or copying can change results. Files sorted by path; skip later candidates sharing a delivery ID or assistant entry ID and timestamp. Foreground tool call ID or completed background batch ID identifies delivery. Never sum child usage into parent usage.
- For potential direct repeats, use [Pi's projection](../pi/context-architecture.md#5-raw-history-and-model-context) at the issuing assistant's parent. Match exact paths and text; no path normalization. Compare direct report text to its visible inline result by full output path. Count each exact line once per path, excluding newlines and lines shorter than 12 trimmed characters. Common boilerplate can match. Nested previews support attempt counts only; no per-tool byte attribution. Git proxy matches direct Bash containing `git diff`, `log`, `status`, `rev-parse`, `cherry` or `merge-base`.
- Raw content, projected history and actual requests differ. Request hooks, partial logs, prior decisions, unobserved tools and provider-specific accounting limit attribution. The script does not read referenced files or run commands from logs. Keep raw sessions, reports and individual outputs private.
