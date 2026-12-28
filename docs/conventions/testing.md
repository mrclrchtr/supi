# Testing convention

## Test admission

Each test must protect an identifiable requirement against a plausible fault. Test names and assertions should make that protection clear; a justification comment is not required for every test.

1. **Protect behavior or a meaningful contract.** Test caller-relevant results, failures, state changes, required external effects, or independently required contracts. A copy of the current implementation is not a requirement.
2. **Use an independent expectation.** Choose expected outcomes from requirements, independently worked examples, or required relationships. Recomputing the implementation's calculation or reusing its own result as the sole oracle does not establish correctness. Literal values are appropriate when they specify the expected outcome independently.
3. **Exercise the relevant boundary.** Choose the least costly interface that detects the fault, including stable module interfaces, lifecycle handlers, and consumer-facing artifacts. Keep the subject under test real. Mocks may isolate collaborators at stable boundaries; assertions about test-local data or mock setup alone do not verify the subject.
4. **Assert the contract, not incidental structure.** Static checks must protect a required rule over the actual exported, serialized, configured, or shipped surface. Exact text, shape, presence, types, call counts, and call order need a contractual reason; prefer observable outcomes otherwise. Required outbound interactions are valid observations at a collaborator boundary. For renderers, assert which facts each view shows or hides (for example, the model is visible collapsed and the conversation ID only expanded), not complete formatted lines with their separators and number formats. For prompts sent to a model, assert that the prompt and the data it carries reach the run, not its instruction wording: rewording a prompt keeps its contract.
5. **Keep distinct protection.** Consolidate tests that catch the same fault at the same boundary. Multiple layers are justified when they catch different faults, such as computation versus integration wiring. Presence-only or type-only checks add no value when existing behavior tests or typechecking already provide that protection.
6. **Make violations fail.** Assertions must fail when the claimed requirement is broken. Assert required preconditions and outcomes before narrowing or returning; missing handlers or unexpected result variants must not silently bypass the check. A no-throw assertion is sufficient only when successful completion is the requirement.
7. **Stay stable through refactoring.** Internal rearrangements that preserve the protected contract should not require test changes. Mocked private forwarding, internal storage layouts, and implementation-derived snapshots are not substitutes for contract coverage.

## When to run a runtime probe

Consider a probe when a plausible failure depends on runtime behavior that focused tests miss. Skip it if existing tests already catch that failure. Label changes and behavior-preserving refactors rarely need a probe.

- For prompt changes, run the [prompt probe](../../scripts/pi-prompt-probe.mjs) once per scenario. Compare the reply and file diff against the assignment. Try a narrow task, an unexpected expansion (expect no edits), and an explicitly authorized expansion. This tests the prompt, not Agent Run integration.
- For new mouse or keyboard interactions, the [TUI probe](../../scripts/pi-tui-probe.mjs) can exercise fullscreen startup and input dispatch. Rendering an image alone misses protocols that startup disables.
- For background turns, the [RPC probe](../../scripts/pi-rpc-probe.mjs) can check whether notices and status records reach the client.

## Review checkpoint

When adding, changing, or reviewing tests, check:

- What requirement and plausible fault does each test protect?
- Which assertion would fail for that fault, and does the test exercise the relevant real subject or artifact?
- Is the expectation independent of the implementation, or is the relationship itself the required contract?
- Does existing coverage or static validation already catch the same fault at this boundary?
- For real language servers, does the test assert an eventual state after restarts, recovery, or server-initiated work with a bounded `waitFor`? Single-shot assertions fit only states the product guarantees immediately.
- Does a request deadline race a step the test does not hold? A test that waits for the server to receive the request before the deadline expires needs dispatch margin on a loaded runner: at least 1 s, against a much longer server delay. A deadline that expires while the server holds the request can stay short.

Use judgment rather than blanket bans on mocks, literals, static checks, or unit tests. Demonstrating a test failing for the target fault can resolve uncertainty; new mutation-testing infrastructure is not required.

## Pi resource loading

Put tests that call `offline.runScript()` in `packages/<pkg>/__tests__/integration/*codemode*.test.ts`. This selects the `pi-runtime` project, which loads Pi without pre-bundling. A missing `deps_ssr/worker.js` usually means the test ran in `unit`; rename the file before debugging the sandbox. See [the project patterns](../../scripts/pi-runtime-tests.mjs).

Use `createOfflineSession` from `@mrclrchtr/supi-test-utils/session` to exercise registered tools through Pi's prompt path without a model network request. The [offline Review example](../../scripts/__tests__/offline-review.test.mjs) scripts a single Reviewer's `read` and `submit_review` calls, binds a TUI context, and resolves the registered `review_run` renderers before calling `tui_render`. Scripted responses are shared in request order; use the controlled background harness when concurrent sessions need independent replies.

Under Vitest, Pi's jiti loader cannot load extension files from disk (`Cannot find module '../dist/babel.cjs'`). A test of resource discovery asserts the discovered path in `getExtensions().extensions` or `getExtensions().errors`, not a loaded factory. Load real extension behavior through inline `extensionFactories`, or probe it with `pnpm exec jiti .scratch/<name>.mjs`.

## Process-spawning tests

- Test pure validation and parsing tables of a script CLI through the exported function. Keep one spawned-CLI case per failure route to cover the wiring.
- Build expensive fixtures (Git checkouts, packed tarballs) at most once per test file and treat them as read-only; give each test its own copy or scratch directory. Examples: the templates in `scripts/__tests__/helpers/release-fixture.mjs` and `packWorkspacePackage` in `scripts/__tests__/pack-staged.test.mjs`.
- Wait for a bounded, observable completion signal rather than spawning a process on each poll. Then verify the result through the real interface. For example, `worktree-delegation.test.ts` waits for lock files to disappear and checks Git's worktree inventory once.
- Exercise equivalent inputs at the cheapest boundary that distinguishes them. Keep a representative end-to-end case for the wiring. For example, `review-workflow.test.ts` resolves Git revision spellings through the real resolver and checks out the resolved pair once, with HEAD elsewhere.

## Local verification

### Choose checks

- Choose the smallest check that catches the likely failure. During development, run focused tests and affected package typechecks. For docs, specs, skills or automation policy, validate the affected content or syntax.
- After changing shared types or interfaces, run `pnpm typecheck:ai` as soon as the change is coherent. When integrating parallel agent work, check the combined changes with Biome, typecheck and focused tests before review.
- Validate config syntax migrations with the tool that reads the config. For pnpm, check that the lockfile diff contains only expected metadata changes and no dependency resolution changes, then run `pnpm install --frozen-lockfile`.
- Full verification is required for shared APIs, cross-package behavior, resolved dependencies, packaging, publishing, shared build/test behavior or unclear impact. Honor explicit verification requests.
- **With Land:** Follow [Order and reuse](#order-and-reuse) before review or verification. Leave policy tests and the fast suite to Land. For full verification, require passing `pnpm test:servers:ai` and `pnpm pack:verify` before Land instead of running `pnpm verify:ai`.
- **Without Land:** Run `pnpm test:policy:ai` for localized code or test changes, `pnpm verify:ai` for full verification.
- For `supi-lsp`, Code Intelligence LSP, `code_*` `structuredContent` or platform-dependent server changes, follow [Server checks](#server-checks).
- **Cross-package changes.** During development, use `pnpm exec vitest run --changed main --project unit` when it is unclear which tests to run. Vitest follows imports and can miss runtime dependencies, so this does not replace full verification.

Land and `pnpm verify:ai` both run `hk check --all`, including typechecks and the regular Vitest suite (policy tests included, `servers` excluded).

When changing shared checks, review [OpenTofu checks](../../infra/README.md#checks), [local test reuse](../adr/0036-local-test-reuse.md) and [CI coverage](ci-verification.md#verification-policy) for affected behavior.

### Order and reuse

- **Order with Land.** Run focused checks before review. After review fixes or a manual rebase, check the combined diff, including conflict resolutions. Run Biome on changed supported files and `node scripts/check-changelog-history.mjs` for package changelog changes before expensive verification. Run checks that a rebase can invalidate inside Land.
- **Reuse with Land.** For full verification, record the passing revision of each server and packaging check separately. Within this task, reuse a pass only when comparing that exact tested tree with the current candidate proves its inputs and environment unchanged. Include staged, unstaged and untracked files, and both sides of any rebase. Never reuse failed, incomplete, explicitly requested fresh or uncertain results.
  - **Servers:** Documentation-only corrections usually need no rerun. Rerun for changes to server code, transitive runtime inputs, fixtures, tests, dependencies or shared test configuration.
  - **Packages:** Rerun for changes to package contents (including shipped READMEs and changelogs), dependencies, manifests or packaging logic. An unrelated repository-only doc edit invalidates neither check.
  - Reuse never replaces Land's own checks or CI.

### Server checks

Run `pnpm test:servers:ai` for changes to `supi-lsp`, the Code Intelligence LSP substrate or a `code_*` `structuredContent` shape. Platform-dependent server behavior (file watching, paths) also requires the Linux check with Docker: `node scripts/linux-servers-test.mjs -- <vitest filters>`.

### Pinned base

Use `--no-rebase` only for review or external checks tied to the exact base. Run `pnpm exec devkit land --jsonl --compact --plan --expect <n>` first, adding `--each "<fast check>"` for multiple commits. This rebases but skips the final check and fast-forward. Run the applicable review and checks, then `pnpm exec devkit land --jsonl --compact --no-rebase --expect <n>` without `--each`. If `main` moves, repeat the plan and affected review or checks before the next attempt. See `node_modules/@mrclrchtr/devkit/docs/reference/land.md` for flag details.

## Landing failures

Inspect the failed phase and reported log first (relative to `git rev-parse --path-format=absolute --git-common-dir`). Retry Land at most once per task without new user authorization, only after correcting a deterministic failure caused by the task: formatting, lint, a duplicate of your own changelog entry, or a reproduced regression in your change. Preserve other work and the original acceptance criteria. Fix the cause, run the failing check, inspect and commit the delta, and repeat affected verification and review. Update the expected commit count and per-commit checks for the retry.

A failed `--each` check needs a correction in the offending commit, not a new tip commit. Stop and ask before rewriting history. Stop and report conflicts, unrelated changes, uncertain causes, infrastructure failures, or any failed retry. Ask before resolving semantic conflicts or changing another contributor's work. Never weaken a check, bypass a hook or retry an unchanged failure.

## Local capacity

For setup, troubleshooting and interpreting measurements, see the [Devkit capacity reference](https://github.com/mrclrchtr/devkit/blob/main/docs/reference/capacity.md). For isolated queue tests and weight comparisons, follow the [Devkit benchmark guide](https://github.com/mrclrchtr/devkit/blob/main/docs/benchmarks/local-checks.md#reproduce-a-capacity-comparison).

Full local suites require Pitchfork 2.40.0 or later on PATH. Pin it once per user (e.g. `mise use -g --pin pitchfork@2.41.0`). Use the same supervisor and state directory across projects. Check `pnpm exec devkit capacity status` for a positive live CPU budget. If missing, have the user [set a shared budget](https://pitchfork.jdx.dev/guides/resource-reservations.html#set-a-budget) before running the suite. Never change personal settings or restart a busy supervisor to make a run fit.

- Full local `test`, `test:ai`, `test:all` and `test:all:ai` runs each request 6 units once, including through check, verify and Land. This is not a worker count; reserved runs report their resolved Vitest worker limit through `DEVKIT_CAPACITY_WORKERS`. Reporter and output options still reserve. The all suite keeps its reservation through the servers group.
- CI, focused runs (files, projects, names, tags or shards), watch, policy, profiling and server-only scripts bypass admission. Direct Vitest calls also bypass it. Use the scripts for full runs; never wrap them in a second reservation. Use `pnpm check` or `pnpm check:ai` for live notices outside Land; raw hk can buffer them.
- Never overlap Vitest in one checkout. Only a coordinated trial may overlap two SuPi suites in separate isolated worktrees, or one SuPi suite with an agreed 8-unit Octalog run. Capacity is not a checkout lock. Keep other work sequential.
- If the budget is missing or a wait times out, inspect `pnpm exec devkit capacity status` and fix the supervisor or wait for holders to finish. Admission waits at most ten minutes; an earlier enclosing deadline still applies. Use Ctrl-C to cancel a waiter. After SIGTERM a cancelled entry can remain visible until capacity frees up; check the queue before retrying. After SIGKILL or supervisor loss, check for surviving workers before retrying: reservations are cooperative.
- Review like profiles with `pnpm exec devkit capacity stats --days 14 --json` after 20 complete observations. Coordinate budget and weight changes in [Devkit #201](https://github.com/mrclrchtr/devkit/issues/201).

## Local test reuse

Only the final local Land check splits out the fixed `supi-tree-sitter` group. Inside the same capacity reservation, hk runs that group first on a miss, then Vitest runs the uncached remainder of the full suite. A failure stops the sequence. A hit skips only the group, not policies or other packages. Do not rely on hits between worktrees.

- Update `land-tree-sitter` cache inputs in `hk.pkl` alongside new readers, including transitive dependencies, fixtures, subprocess inputs, WASM and shared setup. Keep diff-dependent selection out of the cached group. Caller environment alone does not distinguish scopes.
- Use `HK_CACHE=0` for fresh verification, including after changing local tools or environment outside the tracked inputs. CI disables caching and runs the regular suite once.
- A missed input can leave a stale pass on local main ([ADR 0036](../adr/0036-local-test-reuse.md)). Disable caching for the group on a known gap until the declaration and regression coverage are fixed.

## Profiling test cost

- `pnpm test:profile worktree-delegation` runs matching files from the landing suite (no `servers`) three times sequentially with one worker. Omit the filter for the whole suite. Set `--runs N` and `--workers N` to change the sample count and worker budget. Requires macOS or Linux with `/usr/bin/time`.
- `pnpm test:profile --compare main worktree-delegation` measures the same selection in the clean, installed local main checkout and this worktree. Each pair reverses the order. The profiler rejects changes to HEAD, Git status or the set of measured files and passing cases. Keep both checkouts stable: editing an already modified file may not change its status. Avoid concurrent tests.
- `--processes` counts Git starts through PATH and Node processes that inherit NODE_OPTIONS (including Vitest, excluding worker threads). The probes add overhead. Compare like with like.
- Compare CPU time (user + system) separately from elapsed time. Busy cores measure the whole host. File times span the first test start to the last finish, excluding initial imports and suite setup. A range wider than half the median is marked `wide`; repeat under comparable load before attributing a small change to the code.
- The printed directory under `.scratch/` holds raw samples and summaries in `current.json` and, for comparisons, `main.json`. The test rows follow Octalog's `test:benchmark:compare` format with no artificial load. Identical titles within a file are paired by occurrence.
- In CI the `conventional-commits` job saves the landing suite's Vitest JSON from `hk check --all` for 14 days. Download it with `gh run download <run-id> -n vitest-results`. Run `pnpm test:profile --report vitest-results.json --top 20` to rank packages and files without starting tests. Each list defaults to 20 rows. Percentages use the sum of all timed assertions in the report, not elapsed time or CPU time. Files outside `packages/` count towards `(workspace)`.

## Spill-file tests

Make a spill write fail by pointing `TMPDIR` at a path under a missing directory, e.g. with `vi.stubEnv`. A `vi.mock` of `@mrclrchtr/supi-core/spill` misses `writeSpillFile` calls from inside that module, such as `truncateHeadToSpill`. Examples: `packages/supi-core/__tests__/unit/spill.test.ts`, `packages/supi-agent/__tests__/unit/text-caps.test.ts`.

## Cleanup

- Delete tests with no distinct protection; deletion does not automatically require a replacement test.
- Strengthen or consolidate weak tests when their claimed requirement still needs coverage.
- Preserve useful contract checks when replacing implementation-detail assertions. Improve the observation boundary rather than dropping the requirement.

Package layout is defined in [Test layout rules](package-layout.md#test-layout-rules).

## Package checks and regression coverage

- Vitest/esbuild strips types. Alongside `pnpm vitest run packages/<pkg>`, run `pnpm exec tsc -b packages/<pkg>/tsconfig.json packages/<pkg>/__tests__/tsconfig.json`.
- Shared-config changes need regression coverage across `supi-core`, `supi-lsp`, and their settings consumers.
- When public exports change, audit downstream mocks for consumers' actual domain entrypoints; missing exports fail at runtime.
- State-shape changes require updating **every** `createInitialState` mock to match real types.
- `vitest.config.ts` `test.env` blanks host variables that switch product behavior (`HERDR_*`); add new ones there and `vi.stubEnv` them in tests that need them.

## Vitest and Pi mocks

- Keep `vi.mock()` declarations at test-file top level. Use `vi.hoisted()` when mock factories need shared setup; its callback runs before imports and cannot use imported runtime values.
- Use `createPiMock()` / `makeCtx()` from `@mrclrchtr/supi-test-utils`, not local factories. For extension integration tests, isolate collaborators at stable boundaries and invoke captured handlers directly; keep the behavior under test real.
- Every project of the root Vitest config (`unit`, `pi-runtime`, `servers`) gives each test file a private temporary Pi agent directory through `scripts/vitest-agent-dir.mjs`: it sets `PI_CODING_AGENT_DIR` and creates an empty `<agent-dir>/supi/config.json` before test modules load, then removes only that directory after the file. Tests that only need a clean agent directory need no setup; `vi.unstubAllEnvs()` restores this isolated baseline, never the host environment. Do not change `HOME` to isolate SuPi configuration; tests that need a fake home for other behavior, such as path abbreviation, may still stub it.
- Stub `PI_CODING_AGENT_DIR` with `vi.stubEnv` only when a test needs its own global config content, trust data, a missing `<agent-dir>/supi/config.json` (for example to exercise the legacy-config migration advisory), or an alternate agent directory. Use a temporary directory, remove it after the test, and restore with `vi.unstubAllEnvs()`. SuPi resolves global config from Pi's agent directory on demand.
- Prefer `class` for constructor mocks in `vi.mock`. Check hoisting errors' Caused-by chain; prefer static imports when dynamic imports interact with hoisting.
- `createPiMock` stores handlers as `Map<string, handler[]>` (`handlers.get(event)?.[0]`); use `getHandlerOrThrow(pi, event)` from `@mrclrchtr/supi-test-utils` to avoid CI-blocking `noNonNullAssertedOptionalChain`.
- Module-level state persists across Vitest tests (cached ES modules); verify behavior rather than constructor counts.
- Vitest `fsModuleCache` (`node_modules/.vitest-cache`) can retain stale evaluations during refactors; delete it when module errors won't reproduce.
