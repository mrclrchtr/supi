# Language server memory and lifetime

[Issue #881](https://github.com/mrclrchtr/supi/issues/881) reported severe memory pressure with 15 TypeScript servers. **Keep live sessions warm.** Release providers on session shutdown, including failed extension setup. Do not evict idle clients, defer project loading until the first query, or set a global memory limit.

## Ownership

| Boundary | Expected behavior |
| --- | --- |
| Trusted session start | The interactive and headless profiles [acquire a lease](../../packages/supi-code-intelligence/src/substrate/lsp/lifecycle.ts). The [provider host](../../packages/supi-code-intelligence/src/substrate/workspace-provider-host.ts) shares providers by canonical workspace **within one process**. Different trust decisions or Pi agent directories cannot share the same active host. |
| Parallel work | A pending acquisition counts as an owner. Sessions using the same host share its servers, not their target or refactor handles. Different Pi processes or different worktrees can load the same source independently. Reviewers of one Review share its frozen workspace. |
| Task result | Do not infer a leak from a visible result or a removed worktree. An optional [retrospective](../conventions/agent-run-retrospectives.md#lifecycle-boundary) can keep the session alive after `taskResult`. Check terminal `result` and actual lease release. |
| Completion, failed setup or cancellation | [Agent Run](../../packages/supi-agent-runtime/src/run.ts) waits for binding to settle. Before binding, direct session disposal suffices. Once binding starts, use Pi runtime disposal: `session_start` can acquire providers **before** resource discovery fails. Direct `session.dispose()` alone skips `session_shutdown`. |
| Reload or shutdown | Release that session's lease. Only the last owner starts teardown. New owners wait for the host's bounded shutdown before acquiring a replacement. A reload with another owner keeps the server warm. |

A release is **not proof of process exit**. Agent Run disposal and the host's LSP shutdown wait each have a two-second grace period. The [LSP client](../../packages/supi-lsp/src/client/client.ts) allows up to five seconds each for [shutdown and exit](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.18/specification/#shutdown), with process-tree termination and a 500 ms escalation delay on Unix. A slow old process can overlap a replacement. Track each spawned child through its [exit event](https://nodejs.org/api/child_process.html#event-exit), not by name, signal delivery, or the continued existence of its parent. Never terminate unrelated editor servers.

## Lifecycle probe

Two small Git worktrees, one `index.ts` and `tsconfig.json` each, native TypeScript 7.0.2. A temporary offline probe used `startAgentRun`, a scripted provider, the real LSP lifecycle and `child_process` spawn/exit observations. It injected a failure in the resource loader's `extendResources` after `session_start`, not in a handler whose error Pi catches. Counts below are for a sole owner at terminal `result`, before probe cleanup.

| Setup outcome | Before: shutdown events / live servers | After: shutdown events / live servers |
| --- | ---: | ---: |
| Resource loading failed | 0 / 1 | 1 / 0 |
| Canceled during binding, then resource loading failed | 0 / 1 | 1 / 0 |

- With a persistent lease in the first worktree, three children there (cancel, success, failure) kept the original server. Six successive children in the second (success, cancel, success, failure, cancel with failure, success) each took the total from one to two and back to one. No retained child leases.
- The first confirmed file diagnostic took 2,140 ms after acquisition. After the other runs and a pause, changing `export const answer: number = "wrong";` to `export const answer: number = 42;` on disk cleared TS2322 in a **confirmed** response in 3 ms, without a restart.
- An acquisition already pending at release kept the original server. Reacquiring during final shutdown produced one replacement with current diagnostics. All eight spawned servers exited by final release.
- Separate Pi headless probe: reloading one of two sessions kept the same child; reloading the sole owner replaced it. A second parent process on the same root produced a distinct server. Exiting that parent without shutdown left no such PID at the first 100 ms recheck; the other parent's server survived. TypeScript has a [parent watchdog](https://github.com/microsoft/TypeScript/blob/v7.0.2/tsc/cmd/tsgo/lsp.go); do not assume other servers behave identically.

Regression checks: [Agent Run setup](../../packages/supi-agent-runtime/__tests__/unit/agent-run-setup.test.ts) and [shared provider leases](../../packages/supi-code-intelligence/__tests__/unit/substrate/workspace-provider-host.test.ts). The injected failure demonstrates a leak, not how often it happens or whether it caused the reported stalls.

## Cost of a warm workspace

SuPi checkout `b8233063`, macOS arm64, 18 cores, 64 GiB, Node 26.15.0, native TypeScript 7.0.2. One fresh server per row, run sequentially. Figures are individual observations, not latency guarantees or a reproduction of the 15-server incident.

| Server environment | Warm-up (ms) | RSS warm / active / idle / reused (MiB) | CPU through reuse (s) | First / repeat / resumed diagnostics (ms) | Resumed symbol query (ms) | Exit after shutdown began (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Default | 4,854 | 1,571 / 1,571 / 1,547 / 1,548 | 11.64 | 11 / 3 / 5 | 12 | 32 |
| `GOGC=50` | 4,881 | 1,449 / 1,449 / 1,301 / 1,313 | 14.23 | 9 / 4 / 4 | 15 | 36 |
| `GOMEMLIMIT=1536MiB` | 4,346 | 1,419 / 1,419 / 1,380 / 1,382 | 12.29 | 8 / 2 / 5 | 18 | 38 |

### Measurement recipe

1. Use a temporary Pi agent directory, trusted project config and the TypeScript route alone. Clear inherited `GOGC` and `GOMEMLIMIT`. Set only the indicated `lsp.servers.typescript.env` override on the child.
2. Follow [controller startup](../../packages/supi-lsp/src/session/runtime-controller.ts) through detection and `startDetectedServers`. For measurement only, wait for readiness before calling and timing `manager.startWorkspaceSymbolWarmup()`. Before the pass each server used 17 MiB RSS. All passes reported 47 roots, 46 loaded, 46 open files and zero failed probes. Production starts the pass in the background.
3. Query `packages/supi-lsp/src/session/runtime-controller.ts` with [waitForConfirmedDiagnostics](../../packages/supi-lsp/__tests__/helpers/integration-utils.ts), then `workspaceSymbol("LspRuntimeController", undefined, ["packages/supi-lsp/src"])`. Repeat, pause for 40 seconds, then repeat again on the same process. Require confirmed diagnostics without errors and a completed symbol result containing the class. The scoped query avoids unrelated automatic path exclusions.
4. Sample the child with `ps -o rss=,time= -p <pid>` and `vmmap -summary <pid>`. Record host `memory_pressure -Q` and `vm_stat` at each phase. Shut down the runtime owner and verify zero remaining probe children. In all three runs the process exited well before shutdown returned (503 ms).

The default child's physical footprint (`vmmap`) went from about 10 MiB to 1.5 GiB warm and 1.4 GiB idle. Host free percentages (`memory_pressure -Q`, before → active → idle → after) were 53 → 53 → 61 → 61, 58 → 52 → 65 → 65 and 63 → 62 → 58 → 58 respectively. No increase in swap-outs during these runs. Host compression and [memory pressure](https://support.apple.com/guide/activity-monitor/view-memory-usage-actmntr1004/mac) include unrelated workloads; RSS is neither exclusive memory nor macOS `top` MEM.

### Decision

- Most of the observed RSS appeared during [project loading](../../packages/supi-lsp/src/manager/project-warmup.ts), before any user query. TypeScript searches loaded projects. Skipping probes risks incomplete results; deferring them moves seconds of work into a query ([#618](https://github.com/mrclrchtr/supi/issues/618)). Idle eviction would repeat that cost inside a session.
- TypeScript [discards idle query and diagnostic checkers](https://github.com/microsoft/TypeScript/blob/v7.0.2/tsc/internal/project/checkerpool.go) after 30 seconds by default, not the whole server. The 40-second pause samples beyond that interval; it does not establish a steady-state memory floor.
- `GOGC=50` saved 246 MiB idle in this comparison but consumed more CPU. `GOMEMLIMIT` is soft, not an RSS cap. A fixed per-server value cannot account for project size or concurrent applications and may cause excessive collection. Keep both overrides opt-in through the existing server environment, not SuPi defaults. See the [Go GC guide](https://go.dev/doc/gc-guide#Memory_limit).
