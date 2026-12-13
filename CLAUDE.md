# CLAUDE.md

Pi loads SuPi TypeScript extensions from this session's working tree; no build step. After edits, `/reload` or restart Pi. Before a live probe, check out the commit under test in this worktree, then `/reload`. For RPC-level probes (background turns, notices, status records), use `scripts/pi-rpc-probe.mjs`.

## Development status

SuPi is released on npm and follows semver with one shared version. Breaking changes to APIs, commands, config, and extension behavior are allowed when they improve design, but each needs a major release, a `BREAKING CHANGE` commit footer, and a migration step in the affected package changelog. Retired packages are removed from the workspace, marked removal-only in the installer catalog, and deprecated on npm (`npm deprecate`).

## Development model

Trunk-based: `main` is the only long-lived branch and every commit on it must be releasable.

- Work in a numbered worktree on its own branch: `pnpm exec devkit worktree add` creates `supi-wtN` beside the main checkout with the dependencies installed; `pnpm exec devkit worktree remove <N>` from another checkout deletes it. In an existing worktree, first `git merge --ff-only main`. Use `pnpm exec devkit worktree list` to find checkouts and `pnpm exec devkit status` to inspect the current one.
- If installation fails, fix the cause and run `pnpm exec devkit worktree setup` in the new worktree. If devkit was not linked yet, stay there and run the original checkout's `node_modules/.bin/devkit` by absolute path with `worktree setup`.
- If local `main` advances, run `git rebase main` and repeat verification before landing. `land` stops rather than rebasing onto a newer `main`.
- Land finished work yourself; this is the ready-for-release step. From the branch worktree, run `pnpm exec devkit land --expect <n>` ([`@mrclrchtr/devkit`](https://github.com/mrclrchtr/devkit)) with the number of commits you mean to land: it lists the commits, runs the `commit-msg` hook on their messages and the `pre-push` hook (gitleaks) over them, runs the read-only pre-commit steps on the changed files and then `land.check` from `devkit.toml`, and fast-forwards `main` in its worktree. If it fails, stop and report. For a read-only preview, insert `--dry-run` before `--expect`. `--plan` runs hooks and performs any requested rebase. The check is the same as CI's: the `steps` and the `check` hook of `hk.pkl` (lint, typecheck, workflow lint, `pnpm test:ai`, and further fast checks). A further landing check goes into that `check` hook, not onto this command line. Its check is the final gate for the tip; do not run `hk check --all` right before it. Checks outside it, such as `pnpm test:servers:ai` or `pnpm pack:verify`, run before landing when the change needs them.
- Devkit is our own tooling ([`mrclrchtr/devkit`](https://github.com/mrclrchtr/devkit)), shared with our other repositories and open to change at any time. `pnpm exec devkit` without arguments lists its commands, such as waiting for a CI run or printing its failure excerpts; prefer them over ad-hoc `gh` calls or scripts. When landing causes friction, for example in a retro, propose a devkit change rather than a workaround in this repo.
- Verify each commit before it lands. CI checks only the tip of a push, and the maintainer pushes `main` in batches. When landing several commits, add `--each "<fast check>"` (such as `pnpm typecheck:ai`); the rebase runs it after every commit.
- Before every landing, run the `code-review` skill against the merge base with local `main` and resolve its findings.
- The maintainer pushes `main`. Push only in the release process, or to a separate remote branch that the work needs, such as research or prototype results.
- Unfinished work on `main` stays unreachable for users: not registered as a tool, command, setting, or event handler, not exported through `./api` or `./extension`, and absent from READMEs and package changelogs. Tests may reach it. When a feature cannot be hidden this way, propose a feature-flag system before landing it.

## Pi docs-first rule

- Before changing or advising on Pi behavior, read the relevant installed Pi docs (`README.md`, `docs/`, `examples/`) and linked `.md` references. They are in `node_modules/@earendil-works/pi-coding-agent/` at the root of each worktree, the Pi version SuPi targets; use this copy in place of the paths in the system prompt's `<docs>` section. Start with `node_modules/@earendil-works/pi-coding-agent/docs/index.md`; never assume APIs or conventions from memory.
- For request payloads, prompt caching, compaction, and context hooks verified here, see `docs/pi/context-architecture.md`.

## Documentation expectations

- Start at `docs/INDEX.md` for repo docs; follow its maintenance rules when adding docs.
- Before editing a package README, read `docs/conventions/package-readme.md` (section order, At a glance, Context cost rows).
- Docs target the Pi version declared in dependencies; omit version stamps, retain source references.
- Add JSDoc for exported APIs, config surfaces, and non-obvious behavior (including complex internals), not trivial private code.

## Package layout convention

- Before editing files in `packages/<pkg>/`, read `packages/<pkg>/CLAUDE.md` when it exists: it holds package-specific ownership, changelog, and gotchas.
- For new packages or structural work, follow `docs/conventions/package-layout.md` for role-specific boundaries, layout, and source/test configs.
- Before adding a tool or changing its parameters, result shape, or renderer, read `docs/conventions/tool-architecture.md` (per-tool layout, specs, execution, results, rendering). A custom message with `display: true` needs a renderer: see `docs/conventions/tool-rendering.md`.

## Commands

- Prefer lower-noise `*:ai` scripts when available; plain variants are for prettier/interactive output.
- For session-log analysis or tool and prompt size measurements, extend or reuse a report script in `scripts/`; `docs/INDEX.md` § ops lists them.
- Choose validation by impact, not file type. Use the smallest checks that cover the change and its affected consumers.
- For localized code/test changes, run focused tests, affected package typechecks, and `pnpm test:policy:ai`: it checks repo rules against package sources, READMEs, and changelogs. For docs/specs/skills or automation-policy-only changes (e.g. Renovate grouping), use relevant content, syntax, or config validation instead of `pnpm verify:ai`.
- Run `pnpm verify:ai` for workspace-wide impact: shared APIs or cross-package behavior, dependency/lockfile updates, packaging/publishing, or shared build/test configuration. Also run it when impact cannot be safely bounded or the user requests it.
- `pnpm test:ai` runs every Vitest project except `servers`. Real language-server tests are the `servers` project: run `pnpm test:servers:ai` after changing `supi-lsp`, the Code Intelligence LSP substrate, or a `code_*` `structuredContent` shape. `pnpm verify:ai` and `pnpm test:all:ai` run both. For platform-dependent server behavior (file watching, paths), run them on Linux with `node scripts/linux-servers-test.mjs -- <vitest filters>` (Docker).
- Report checks run, failures, and validation skipped.

## Architecture

The root Pi manifest serves development/local/git installs; published runtime packages install independently, without a meta-package. Add installable extensions to root `pi.extensions`, never library-only packages.

## Packaging conventions

- Published pi-packages export `./extension`; reusable APIs export `./api` (omit when absent). Use explicit subpaths, not package-root (`.`) or cross-package `src/...` imports.
- Library-only packages expose neither `./extension` nor `pi.extensions` and use normal npm dependency resolution.
- `pi.extensions` / `pi.prompts` / `pi.skills` / `pi.themes` entries must be **real package-relative paths**, not `exports` aliases.
- Installable packages list every `@mrclrchtr/supi-*` dependency in both `dependencies` and `bundledDependencies`: [Pi module isolation](https://github.com/earendil-works/pi/blob/main/docs/packages.md) makes transitive npm resolution unreliable.
- Forward a bundled extension-bearing package through `pi.extensions` via `node_modules/<pkg>/src/extension.ts` only when the consumer depends on its registered extension behavior (tools, commands, hooks); standalone installs load only the top-level package's extension manifest. Consumers that use only its library entry points (`./api`, `./headless`) bundle it without forwarding, so installing them adds no surface the user did not install, and list it as API-only in `scripts/__tests__/bundled-extension-refs.test.mjs`.
- Runtime dependencies belong in the publishing package; root-only tooling belongs in root `devDependencies`, not `dependencies`.
- For packing/publishing, see **Publish pipeline** below.

## supi-core entry points

`@mrclrchtr/supi-core` is library-only; `/supi-settings` belongs to `@mrclrchtr/supi-settings`. Prefer domain subpath exports to load only needed dependencies; use `./api` for symbols from 3+ domains.

## Self-registering resources via `resources_discover`

Register prompts, skills, and themes through `resources_discover`, not static `pi.prompts` / `pi.skills` / `pi.themes`, so discovery works standalone and through the workspace root.

Derive `baseDir = dirname(dirname(fileURLToPath(import.meta.url)))`; return `{ skillPaths: [join(baseDir, "skills")], promptPaths: [...] }` from the handler.

`supi-skill-patches` owns upstream sync and compatibility patches. Its generated root `skills/` catalog serves skills.sh; `.claude-plugin/marketplace.json` groups the public catalog. Keep it out of root `pi.skills`; selected `.pi/skills/` entries link to it.

## Settings registry

Register a `SettingsModule` with `registerSettings()` from `@mrclrchtr/supi-core/settings` during the extension factory. Use `defineConfigSettings()` for fixed config sections; catalog-backed/multi-store modules implement the interface directly.

- Modules provide async `read()` and `apply()` and own persistence/refresh; the UI owns pending/error presentation.
- Preserve explicit versus inherited/default values: Inherit/Reset deletes the scoped key.
- Apply changes live where possible; a tool toggle follows `docs/conventions/tool-architecture.md` § Setting-gated tools. A field read only at startup sets `requiresReload: true` (or `apply` returns `reloadRequired`) so `/supi-settings` offers the reload; never return an own "/reload" notice.

## Shared gotchas

### Event & session semantics
- `pi.on("tool_result")` can modify output after execution; `pi.on("tool_call")` can mutate input or block execution, not add result content.
- Use `session_shutdown` for cleanup, not `session_end`.
- `session_info_changed` fires on display-name changes via `/name`, RPC, or `pi.setSessionName()`; use it for reactive titles.
- Use `pi.events` for extension-to-extension communication; prefer `pi.on()` for Pi lifecycle events.
- `createAgentSession()` children do not bubble `agent_start`/`agent_end` to parent handlers; signal activity through `pi.events`.
- Emit `supi:working:start` / `supi:working:end` via `pi.events.emit(name, { source: "supi-<pkg>" })` for long-running work; `tab-spinner` listens. Always emit `end`, including on failure, cancel, and timeout. Background language-server work with no caller (the TypeScript project warm-up) is shown in the LSP footer through `ProjectServerInfo`, not through `supi:working`.
- Agent Runs with the Ambient Capability Policy load discovered extensions in the same process, sharing their module state with the parent. Keep extension state per `pi` (closure or `pi.events`), not module-level; an extension that serves only the user returns early when `isAgentRunChild(pi)` from `@mrclrchtr/supi-core/session` is true.
- Wrap agent runs whose result the session abandons (such as side branches left with `navigateTree`) in `runSideRun()` from `@mrclrchtr/supi-core/session`; it pairs `supi:side-run:start`/`end` so listeners such as prompt suggestions skip that run.

### UI & rendering
- `ctx.ui.theme` has no `"info"` color; use `"accent"` / `"dim"` for info-level UI.
- Pi sets titles on `this.ui.terminal` at startup and `/name`, bypassing `ctx.ui.setTitle`. Recompute with `pi.getSessionName()` and `ctx.cwd` instead of intercepting `setTitle`.
- `renderShell: "self"` on `pi.registerTool` removes Pi's Box (background/padding); provide framing yourself. Reserve for full-screen control.
- `ctx.ui.select()` accepts only `string[]`; encode metadata in labels (e.g. `"[id] name"`).
- `ctx.ui.custom()` reports OSC 7501 program status only with `blocked: { kind, message }` (typed in `ExtensionUIContext`, absent from Pi docs). Pass it for overlays that wait for the user after background work, not for loaders. `select`/`input` default to `"question"`, `confirm` to `"permission"`; override with `blockedKind`.

### Dependencies & tool behavior
- Pi core peers (`@earendil-works/pi-*`, `typebox`) use `"*"` ranges per Pi package docs; do not tighten them.
- Import cycles can corrupt TypeBox schemas at module evaluation (`undefined` bindings), producing misleading "must have type 'object'" errors. Inspect the wire payload. `noImportCycles` is enforced; keep spec imports in leaf modules (`input.ts`, shared constants).
- `createBashTool` applies `commandPrefix` **before** `spawnHook`; hooks needing raw commands must strip the prefix and reapply it to the result.
- For dependency changes, run `pnpm install` before editing `.ts` files.

### Dev workflow
- `hk.pkl` builds on the devkit Hook Baseline. The pre-commit hook is read-only: on a Biome or whitespace failure, run `mise exec -- hk fix`, review, and stage. The pre-push hook only scans the pushed commits with gitleaks; CI on `main` is the first full verification. Branch checkouts, merges (including `git pull`), and rebases run `pnpm install --frozen-lockfile`.
- `.pi/supi/config.json` is tracked. For live settings probes, merge one key into it and restore it with `git checkout -- .pi/supi/config.json`; never overwrite the whole file.
- Use `pnpm exec jiti .scratch/<name>.mjs` for TS runtime probes. `.scratch/` is gitignored, and scripts outside the worktree resolve Pi packages from a global install instead of the workspace. Node `--experimental-strip-types` breaks on TS parameter properties here.
- Dependency install scripts use `allowBuilds` in `pnpm-workspace.yaml` (`true` allows, `false` skips); keep `tree-sitter-cli` enabled so its native binary is installed.
- Use `pnpm typecheck:ai` for project-reference builds, not ad-hoc `tsc --noEmit`.
- Report tool failures by throwing from `execute()` or returning `isError: true` with structured failure data. Error text alone is success; valid zero-result searches are not failures.
- Reproduce provider errors with `pi -p "Say ok" --model openai-codex/<model> --no-session`. Codex uses WebSockets under `transport: auto`; set `"transport": "sse"` in `~/.pi/agent/settings.json` to instrument HTTP.

## Publish pipeline

Use staging, not direct `pnpm pack` (which can emit `../` dependencies). Staging dereferences workspace symlinks, exports npm-compatible manifests (rewrites `workspace:`, strips dev dependencies, preserves bundles), runs `npm pack`, and validates paths/manifests and extraction.

For Extension Package changelog authoring, inclusion, and release-version checks, follow [the package changelog convention](docs/conventions/package-changelogs.md). Package notes are hand-curated; release preparation drafts only the root changelog.

```bash
node scripts/publish.mjs packages/supi-lsp           # pack + verify
node scripts/publish.mjs packages/supi-lsp --publish # pack + verify + publish
```

## Release & tagging convention

- To release, follow `.pi/skills/release/SKILL.md` ([release preparation](docs/conventions/release-preparation.md)). Versions change only through `pnpm release:prepare`.
- CI creates one `vX.Y.Z` tag and GitHub release per Release Commit (`chore: release X.Y.Z` on main), not per-package tags. Never move or delete tags.
- Root and every non-private package share the version. Private `supi-test-utils` and `supi-skill-patches` are outside lockstep.
- Commit type decides root changelog inclusion: commit user-visible changes, including shipped skills and docs, as `feat`/`fix`/`perf` ([release preparation](docs/conventions/release-preparation.md) § Decisions, "Draft source").

## Agent skills

- GitHub Issues (`gh`) are the tracker; external PRs are not a triage surface. For issue operations and merging an external PR, see `docs/agents/issue-tracker.md`.
- Use triage vocabulary from `docs/agents/triage-labels.md`.
- For domain-model changes, follow `docs/agents/domain.md`; `GLOSSARY-MAP.md` links domain contexts and ADRs.

## Testing patterns

- When adding, changing, reviewing, or removing tests, follow [the testing convention](docs/conventions/testing.md) for test admission, coverage value, and the review checkpoint.
- Keep `vi.mock()` declarations at test-file top level. Use `vi.hoisted()` when mock factories need shared setup; its callback runs before imports and cannot use imported runtime values.
- Use `createPiMock()` / `makeCtx()` from `@mrclrchtr/supi-test-utils`, not local factories. For extension integration tests, isolate collaborators at stable boundaries and invoke captured handlers directly; keep the behavior under test real.
- Shared-config changes need regression coverage across `supi-core`, `supi-lsp`, and their settings consumers.
- For global `defineConfigSettings` tests, pass `homeDir` in options rather than changing `process.env.HOME`.
- Auto-fix unused imports with `pnpm exec biome check --write --unsafe <files>`; cap output with `--max-diagnostics=20` if the full check OOMs.
- Prefer `class` for constructor mocks in `vi.mock`. Check hoisting errors' Caused-by chain; prefer static imports when dynamic imports interact with hoisting.
- `createPiMock` stores handlers as `Map<string, handler[]>` (`handlers.get(event)?.[0]`); use `getHandlerOrThrow(pi, event)` from `@mrclrchtr/supi-test-utils` to avoid CI-blocking `noNonNullAssertedOptionalChain`.
- Vitest/esbuild strips types. Alongside `pnpm vitest run packages/<pkg>`, run `pnpm exec tsc -b packages/<pkg>/tsconfig.json packages/<pkg>/__tests__/tsconfig.json`.
- When public exports change, audit downstream mocks for consumers' actual domain entrypoints; missing exports fail at runtime.
- State-shape changes require updating **every** `createInitialState` mock to match real types.
- After adding a package, run `pnpm install` to refresh workspace links.
- Module-level state persists across Vitest tests (cached ES modules); verify behavior rather than constructor counts.
- `vitest.config.ts` `test.env` blanks host variables that switch product behavior (`HERDR_*`); add new ones there and `vi.stubEnv` them in tests that need them.
- Vitest `fsModuleCache` (`node_modules/.vitest-cache`) can retain stale evaluations during refactors; delete it when module errors won't reproduce.
- `noImportCycles` counts `export ... from` re-exports, not `import type`; delete dead type re-exports rather than suppressing.
