# Historical cache drops: what a session can show

Decision for [#425](https://github.com/mrclrchtr/supi/issues/425): **recommend a small follow-up for historical reports**. Show recorded prompt and tool changes alongside an existing drop and use recorded refreshes for miss estimates. Do not classify these observations as causes. No runtime change is part of this investigation.

## What the records add

[Extraction](../../packages/supi-debug/src/cache/forensics/extract.ts) derives turns from assistant usage. [Findings](../../packages/supi-debug/src/cache/forensics/forensics.ts) compare hit rates and retain known causes. Tool correlation describes calls, not changes to the declarations available to the model. A tool can be redefined without being called. Two histories with identical assistant usage can therefore produce identical reports today even if only one contains a redefinition and a refresh.

| Persisted evidence | Interpretation for a follow-up |
| --- | --- |
| First `message` with `role: "system"` | Establish a baseline, not a change. Older sessions can start without one. A late first declaration cannot explain a transition from unknown state. |
| Later system messages | Compare the effective prompt and tool declarations at the two comparable assistant turns. `sections` patches individual names (`null` deletes); `content` appends. `toolsRemoved` removes by name; `toolsAdded` can replace a declaration under the same name. Comparing only names misses that case. |
| `compaction.systemMessage` | Replace prior state with this complete checkpoint, not a patch. Do not replay retained system messages over it. Without a checkpoint, mark state unknown until a new baseline. Never compare across compaction. |
| `usage` with `kind: "cache_warm"` | Evidence of a recorded refresh, not an assistant response, a confirmed cache hit, or proof of continued reuse. Other kinds are valid usage, not refreshes. |

Use Pi's [session format](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/session-format.md#entry-types) and public [transcript helpers](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/utils/transcript.ts). Fold each patch with `getCurrentSystemMessage([previousState, patch])` when a baseline exists. Compare `getCurrentSystemPrompt` and full ordered `getCurrentTools` results in memory. Keep unknown distinct from an empty prompt or tool list. A patch reverted before the next comparison is not a net change.

This describes the transcript, not the wire payload. [Request hooks](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/extensions.md#context_with_system) can rewrite the request, and [provider handling](context-architecture.md#tier-3--cache-breaks) varies. Neither a change nor a long gap proves expiry. No recorded change does not rule out a different request prefix.

## Worked example: one drop, two clocks

Synthetic entries on one branch and model. Prompt tokens are `input + cacheRead + cacheWrite`; writes are zero here.

| Time | Entry | Prompt tokens | Cache reads | Assistant hit rate |
| --- | --- | ---: | ---: | ---: |
| 10:00 | Assistant A | 50,000 | 45,000 | 90% |
| 10:04 | `cache_warm` | 60,000 | 50,000 | — |
| 10:06 | Assistant B | 65,000 | 20,000 | 31% |

- **Assistant comparison:** A → B drops 59 percentage points over six minutes in both reports. The refresh is not a third turn. Its recorded timestamp is two minutes before B.
- **Estimate at B:** `min(previous prompt tokens, B prompt tokens) − B cache reads`. SuPi uses A: 30,000 tokens. Using the refresh instead gives 40,000. A smaller refresh could reduce the estimate instead.
- **Estimated extra cost:** B pays $0.135 for 45,000 input tokens and $0.006 for 20,000 reads. The difference is $2.70 per million tokens, so the estimate changes from $0.081 to $0.108. This excludes the refresh's own cost. Neither estimate measures actual prefix overlap.

[Pi's cache calculation](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/cache-stats.ts) uses the latest positive-size request, including warming, for missed tokens, elapsed time and model comparison. It uses `responseModel ?? model` for assistant identity and can look up a read price when reads are zero. SuPi compares configured assistant models and falls back to a zero read price, which can overestimate savings. Historical reports should preserve the assistant gap and model comparison, not reproduce live notices or substitute today's model prices. Pi's cache scanner is not a public package export.

## Follow-up acceptance criteria

1. Keep `parseSessionEntries` and `migrateSessionEntries`. Process only `sessionManager.getBranch()` for history or the [last persisted leaf's ancestry](../../packages/supi-core/src/session-utils.ts) for files. Navigation without a new entry need not be visible on disk. A sibling's patches and refreshes must not leak in. The final compacted context alone loses earlier comparisons.
2. Add optional `promptChanged` and `toolsChanged` flags to existing drops (absent means unknown, false means known equal), `refreshRecorded` and, when timestamps allow, `sinceRefreshMs`. Compare against the same prior assistant used for the rate drop. Keep annotations separate from `cause`, thresholds, breakdown counts and tool correlation. Allowlist only flags and durations, never text, names, arguments, credentials or paths.
3. Keep a separate miss baseline. A `cache_warm` with positive prompt tokens replaces it and signals cache reporting. A zero-size refresh does not replace it. The next positive-size assistant advances it normally. Preserve the existing exclusion of misses at or below 1,024 tokens. Warming must not consume pending structural notes, advance turn numbers, change assistant hit rates or reset the assistant comparison. Ignore unknown usage kinds for both comparisons.
4. Clear both comparisons and refresh timing on compaction or `branch_summary`. Keep the first assistant after a reset unpaired. Preserve legacy-only `supi-cache-turn` records and native precedence with legacy notes and fingerprints. Do not infer native state from a legacy fingerprint.
5. Cover the example above, a same-name replacement, a reverted patch, missing baselines, checkpoints with and without state, sibling navigation, unknown usage and redaction. Keep live monitoring, warming policy and notices in Pi. No new snapshots, provider simulation or separate warming-cost report.

## Verification

- `pnpm exec vitest run --project unit packages/supi-debug/__tests__/unit/cache/forensics packages/supi-debug/__tests__/unit/cache/report`: 76 tests passed, including legacy merging, reset boundaries, tool windows and reporting.
- Temporary offline probe using Pi's public parser, migration, `buildSessionContext` and transcript helpers: confirmed section replacement/deletion, same-name tool replacement, removal, absent initial state and compaction with and without a checkpoint. Selecting a sibling excluded the patch and refresh. Adding a patch, warming and an unknown usage kind left today's extracted turns identical to A and B alone (30,000 tokens, $0.081, six minutes). The refresh-based result above is calculated, not an implemented SuPi result.
- Checked installed public exports against the linked upstream sources. No live provider requests, private session sampling or old-runtime tests. The probe demonstrates distinguishable records, not how often they explain real drops.
