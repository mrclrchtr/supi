# SuPi docs index

Reference material for agents that develop Pi extensions in this repo. Docs here are facts, rules, checklists, and examples — no narrative prose.

## Reading order

1. Installed Pi docs first (`node_modules/@earendil-works/pi-coding-agent/docs/index.md`) — never assume Pi APIs from memory.
2. `pi/` below — Pi mechanics that affect extension design, verified against installed Pi docs.
3. `conventions/` below — SuPi conventions for package layout, tool architecture, and rendering.
4. Per-package `CLAUDE.md` — package-specific gotchas; surfaced by `code_orientation(focus={path: "packages/..."})`.

## pi/ — Pi mechanics for extension developers

| Doc | Answers | Read when |
| --- | --- | --- |
| `pi/tool-call-diagnostics.md` | Synthetic tool probes, constrained sampling, argument validation and privacy | You investigate malformed tool calls or provider schema handling |
| `pi/tool-guidance.md` | How to design and register Pi tools with minimal context cost: placement rules (prefix vs. result vs. free channels), naming, metadata budgets, output limits, checklist | You add or change any model-callable tool |
| `pi/context-architecture.md` | What Pi sends to the model and what it costs: billing tiers, cache breakpoints, free channels, raw history vs. projected context, token accounting, persistent edits, request hooks, and lifecycle boundaries | You touch system prompts, tool metadata, injected messages, history, or compaction |
| [Historical cache drops](pi/cache-drop-evidence.md) | What recorded prompt changes, tool declarations and cache refreshes reveal | You interpret historical hit rates or estimate missed tokens |
| `pi/model-call.md` | Pi-owned requests, the shared SuPi completion module, and separate routing identities | You need a model call outside the agent loop |

## conventions/ — SuPi conventions

| Doc | Answers | Read when |
| --- | --- | --- |
| [Package layout](conventions/package-layout.md) | Package boundaries, manifests, bundles, resource discovery, staging and test layout | You add or restructure packages, change exports or dependencies, pack or publish |
| [Extension runtime](conventions/extension-runtime.md) | Settings registration, events, session isolation, activity, UI and Bash hooks | You change extension behavior in these areas |
| [Testing convention](conventions/testing.md) | Test admission, coverage, [when to run a runtime probe](conventions/testing.md#when-to-run-a-runtime-probe), [profiling test cost](conventions/testing.md#profiling-test-cost), and cleanup | You [choose checks](conventions/testing.md#choose-checks), prepare to land, [diagnose a failed landing](conventions/testing.md#landing-failures), assess runtime risk or add, change, review, profile, or remove tests |
| [Live review probes](conventions/live-review-probes.md) | Disposable Git fixture, provider setup and RPC checks | You test review calls or restore follow-ups across Pi runs |
| [Review engine](conventions/review-engine.md) | Reviewer isolation, frozen workspaces, submissions, checkpoint delivery and private evidence | You change a Review boundary or follow-up lifecycle |
| [Code Intelligence](conventions/code-intelligence.md) | Target identity, inspection, tool results, providers and workspace observations | You change a Code Intelligence workflow or adapter |
| [Child codemode](conventions/child-codemode.md) | Opt-in Agent and Reviewer codemode: scoped tools, auxiliary-model authorization, lifecycle, and verification | You implement codemode for child sessions |
| [Agent Run retrospectives](conventions/agent-run-retrospectives.md) | Optional post-result assessment turn, Debug opt-in and logging, lifecycle boundaries, and user-requested historical gathering | You implement or discuss Agent Run retrospectives or gather past feedback |
| [Installer design](conventions/installer.md) | Approved npx CLI design: two-scope Installation Matrix, presets, trust, source limits, failures, and verification requirements | You implement or change the SuPi installer |
| `conventions/tool-architecture.md` | Internal architecture for tool packages: per-tool directory layout, spec/guidance modules, workflow, result assembly, presentation adapters, Pi adapter, context-channel ownership | You add or restructure a package that registers tools |
| `conventions/tool-rendering.md` | Transcript rendering: `renderCall`/`renderResult`, `details` contract, lifecycle, offline preview CLI and fixtures | You add or change tool renderers |
| `conventions/code-runtime-architecture.md` | Ownership split of the code stack: `supi-code-intelligence`, `supi-lsp`, `supi-tree-sitter`, `supi-code-runtime` | You work on the code-understanding stack |
| [Code language capability baseline](conventions/code-language-baseline.md) | Approved, not-yet-qualified baseline for six language families: operations, source-form limits, C/C++ associations, and required Linux/macOS verification | You implement or verify language compatibility in the code-understanding stack |
| [Graph reference selection](conventions/code-graph-reference-selection.md) | File-distributed reference selection, consistent Read-next guidance, and acceptance cases | You change Graph reference selection or its presentation |
| [GitHub infrastructure](../infra/README.md) | OpenTofu state, imports, plans and repository settings | You change GitHub settings, required checks, labels or release tag rules |
| [CI and release gates](conventions/ci-verification.md) | PR checks, pre-tag verification, immutable release candidates, manual retries, and Renovate grouping | You change CI jobs, releasing, workspace dependencies, or dependency-update policy |
| [Release preparation](conventions/release-preparation.md) | Local git-cliff preparation, curated release notes, Release Commits on main, and recovery | You prepare a release, change release notes generation, or change version bumping |
| [Package READMEs](conventions/package-readme.md) | Section order, At a glance block, Context cost table rows, token rounding, and what to leave out of a package README | You write or change a package README |
| [Extension Package changelogs](conventions/package-changelogs.md) | Manual package-note authoring, native Pi update notices, and artifact/release validation | You implement or maintain package changelog authoring and delivery |

## adr/ and agents/

- `adr/` — architecture decision records. Read only the ADRs for the subsystem you change.
- [ADR 0023: Pi-owned model requests](adr/0023-pi-owned-model-requests.md) — shared direct request handling, separate routing identities, and Agent Run endpoint preservation.
- [ADR 0024: Shared code-intelligence exclusions](adr/0024-shared-code-intelligence-exclusions.md) — one configured list for automatic LSP work and broad AST searches.
- [ADR 0022: Request-confirmed, LSP-agnostic diagnostics](adr/0022-request-confirmed-lsp-agnostic-diagnostics.md) — current diagnostic source, confirmation, scheduling, and coverage policy; supersedes the diagnostic-confirmation parts of ADR 0020.
- [ADR 0025: Installation Matrix declarations](adr/0025-installation-matrix-declarations.md) — direct package declarations stay separate from effective resource activation.
- [ADR 0026: Session-provided Web capabilities](adr/0026-session-provided-web-capabilities.md) — loaded `supi-web` supplies Web tools to Agent and Reviewer children, without bundling and with silent omission.
- [ADR 0027: Retrospective Evidence sources](adr/0027-retrospective-evidence-sources.md) — Session Facets, Agent Run Retrospectives, and Tooling Retrospectives stay separate sources; only `supi-insights` reads Debug events.
- [ADR 0028: SuPi project config trust](adr/0028-supi-project-config-trust.md) — everything under `.pi/supi/` applies only in trusted projects; sections declare trust-exempt keys and reads require a trust decision.
- [ADR 0033: Shared input owner](adr/0033-shared-input-owner.md) — one Pi editor for the optional frame and prompt suggestions.
- [ADR 0034: Global SuPi config follows Pi's active agent directory](adr/0034-global-config-follows-pi-agent-directory.md) — global config uses `<agent-dir>/supi/config.json`; no fallback to or copy from `~/.pi/agent/supi/config.json`.
- [ADR 0035: Codemode as a separate package](adr/0035-codemode-as-separate-package.md) — optional script helpers independent of Pi patches.
- [ADR 0036: Reuse local Tree-sitter test results](adr/0036-local-test-reuse.md) — one fixed hk group in Land, independent verification in CI.
- [Code Intelligence: bounded workspace observations](../packages/supi-code-intelligence/docs/adr/0003-bounded-workspace-orientation.md) — generic inventories, native declarations, output budgets, captured results, and instruction delivery.
- `agents/` — issue tracker and triage workflow for agent work in this repo.

## ops/

`ops/` holds operational notes and investigation reports.

- [Session Capability Profiles](ops/session-capability-profiles-design.md) — approved profile configuration, session-copy rules, selector behavior, and implementation checks.
- [Web Search design investigation](ops/web-search-design.md) — approved bx search design, automated verification, and live tool checks.
- [Tool fallback benchmark](ops/tool-fallback-bench.md) — short tasks on a public repository that measure results, cost, and `read`/`edit` use against `bash` per prompt variant: method, steps for wording experiments, findings, limits; results per topic in `ops/tool-fallback-bench/`.
- [README screenshot recorder](../screenshots/tapes/record.sh) — run the offline Extras demos in a disposable project. Live tapes require an explicit demo account and may cost money.
- [Prompt cost report](../scripts/prompt-cost.mjs) — per-tool characters in the request prefix and in the codemode declaration that `searchTools()`/`describeTool()` return; run before and after changing a tool description, parameter schema, or `outputSchema`; `--json` adds the codemode call signature text; `--isolated --tui` measures README costs without user settings or extensions; `--tui` and `--settle-ms <n>` include TUI-only and late-registered tools; `--skill <path>` reports a skill's catalog and invocation size; `--max-declaration-chars <n>` and `--max-codemode-chars <n>` (`pnpm declarations:check`) fail on workspace tools over the budget.
- [Declaration size breakdown](../scripts/declaration-size.mjs) — codemode declaration characters of one exported output schema per property path, including candidate schemas; use it to choose which unions to merge.
- [Language server memory and lifetime](ops/lsp-memory.md) — TypeScript warm-up, idle memory, reuse latency, and Agent Run shutdown probes.
- [Code tool usage report](ops/code-tool-usage.md) — session-log report of `code_*` result status, size, and the agent's next call, with interpretation limits.
- [Bash batch report](ops/bash-batch-report.md) — local before/after session cohorts, wrapper and helper adoption, result sizes and follow-up reads.
- [Agent Run routing report](ops/agent-run-routing.md) — session-log export and Jev classification of which profile the parent picks for which kind of Delegation Task, with the baseline before the `explore`/`general` roles.
- [Agent Run usage report](ops/agent-run-usage.md) — session-log report of deduplicated Agent Run and Plan Critic checkpoints plus local reviewer replays: tool counts, heuristic test/typecheck/build calls per profile, repeated commands, and coverage limits.
- [Coordinator context across reviews](ops/review-context.md) — parent turn usage, instruction rereads, report overlap and cross-project coverage limits.
- [Review history](ops/review-pilot-report.md#review-history-without-pilot-data) — sample saved review results by repository, period and profile; inspect usage and finding counts without pilot data.
- [Full review history costs](ops/review-retention.md) — offline checkpoint usage, cache transitions and scripted `continue` vs `fresh` comparison.
- [Fix Verification benchmark](ops/fix-verification-benchmark.md) — offline fixtures, authorized paired runs, defect grading and cost comparison for `verify` versus `continue`.
- [Review pilot report](ops/review-pilot-report.md) — opt-in local comparison of reviewer models from saved pilot measurements and Finding Assessments: comparison groups, usefulness denominators, session-branch divergence, recovery, timing, and interpretation limits.
- [Code Orientation directory navigation](ops/code-orientation-directory-navigation.md) — inline entry points and direct files: evidence, change, benchmark results, and expected session effects to re-evaluate.

## Package design references

- [Background delegation](../packages/supi-agent/docs/background-delegation.md) — approved execution, completion, cancellation, capacity, and Usage accounting for background Agent Runs.
- [Resumable Delegation Conversations](../packages/supi-agent/docs/resumable-conversations.md) — reusable child context, parent-owned persistence, branch behavior, and follow-up Agent Runs.
- [Footer contributions](../packages/supi-core/src/footer-registry.ts) — read before adding a footer entry: placements, priorities, glyph modes, the same-key `setStatus` fallback, and `FOOTER_INVALIDATE_EVENT`. Every entry with a status fallback or spinner uses `createFooterStatus` (the `noManualFooterStatus` Biome plugin rejects direct `FOOTER_INVALIDATE_EVENT` emits); it sends the status only on change, themes it only in the TUI, and animates only in the TUI. Reference implementation: [`supi-review/src/indicator/review-indicator.ts`](../packages/supi-review/src/indicator/review-indicator.ts).
- [Code Intelligence tool-output benchmark](../packages/supi-code-intelligence/docs/bench.md) — deterministic native-vs-`code_*` token, call, and precision/recall comparison on a frozen corpus, with a committed baseline.

## Design examples

- Code Intelligence output comparison: [pre-change output](../packages/supi-code-intelligence/docs/orientation/current.md) and [approved target](../packages/supi-code-intelligence/docs/orientation/target.md). Each file contains only frozen agent-visible design examples. Their temporary capture paths can expire.

## Maintenance rules

- Keep docs as reference material: rules, tables, checklists, code examples. Remove narrative prose.
- Add new docs under `pi/` (Pi mechanics, must be verified against installed Pi docs) or `conventions/` (SuPi choices), and add a row to this index.
- Keep links relative so moves stay cheap.
