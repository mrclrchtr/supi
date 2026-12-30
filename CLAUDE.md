# CLAUDE.md

Pi loads SuPi TypeScript extensions from this session's working tree; no build step. After edits, `/reload` or restart Pi.

## Development status

The root and all public npm packages share one SemVer version. Breaking changes to APIs, commands, config, and extension behavior are allowed when they improve design, but each needs a major release, a `BREAKING CHANGE` commit footer, and a migration step in the affected package changelog. Retired packages are removed from the workspace, marked removal-only in the installer catalog, and deprecated on npm (`npm deprecate`).

## Development model

Trunk-based: `main` is the only long-lived branch and every commit on it must be releasable.

devkit manages Git worktrees, checks commits and repository setup, and lands changes on local `main`. Prefer it over ad-hoc scripts or `gh`. Use `pnpm exec devkit --help` for commands, `pnpm exec devkit <command> --help` for options and `pnpm exec devkit ci stats --workflow ci.yml` for job and step timings. See `github.md` in the bundled reference for run inspection and failure diagnosis. Before changing Devkit integration, read the matching reference in `node_modules/@mrclrchtr/devkit/docs/reference/`: `land.md` for check wrappers and diagnostics, `hook-baseline.md` for shared hooks, `capacity.md` for reservations and progress. Propose landing fixes in [devkit](https://github.com/mrclrchtr/devkit).

- Find checkouts with `pnpm exec devkit worktree list`. For changes, use a numbered worktree on its own branch (`pnpm exec devkit worktree add`). Run `pnpm exec devkit worktree remove <N>` from another checkout.
- In an existing worktree, run `git status --short --branch && git merge --ff-only --no-autostash --no-overwrite-ignore main && pnpm exec devkit status` before reading code. Omit the last command if devkit is not installed. Wait for the sequence to finish before running other Git commands. On failure, stop and report the error. Account for existing commits and local changes separately.
- Fix install failures and retry `pnpm exec devkit worktree setup` in the new worktree. If unlinked, use the original checkout's absolute path to `node_modules/.bin/devkit`.
- Seek independent design review before implementing architecture decisions that are expensive to reverse.
- Before landing, assess the combined edits and check results in context. Fill gaps with a diff summary and selected hunks.
- Before review or checks tied to an exact base, follow [Pinned base](docs/conventions/testing.md#pinned-base).
- Choose review by risk, including for `implement` tasks. Run the `code-review` skill against the merge base with local `main` on request or for substantial non-mechanical changes, architecture changes, complex interactions or costly failure modes (e.g. concurrent session writes, installer migrations, breaking tool APIs). Let the skill select the review axes even without an issue. Resolve findings before landing.
- Batch corrections before verification. Repeat a review only to verify blockers, assess materially changed behavior or new risks, or meet an explicit requirement. An amend or clean rebase alone does not trigger a review.
- Land finished work yourself with `pnpm exec devkit land --jsonl --compact` (automatic rebase). For multiple commits add `--expect <n> --each "<fast check>"` (e.g. `pnpm typecheck:ai`): CI tests only the tip. For a read-only preview use `--dry-run`; `--plan` can rebase.
- If Land fails, stop and follow [Landing failures](docs/conventions/testing.md#landing-failures) before any retry. Review conflict resolutions before landing again.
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

## Package instructions

- Before editing files in `packages/<pkg>/`, read `packages/<pkg>/CLAUDE.md` when it exists: it holds package-specific ownership, changelog, and gotchas.

## Commands

- Prefer lower-noise `*:ai` scripts when available; plain variants are for prettier/interactive output.
- For session-log analysis or tool and prompt size measurements, extend or reuse a report script in `scripts/`; `docs/INDEX.md` § ops lists them.
- Before choosing checks, changing shared types, interfaces, checks or config syntax, integrating parallel work, reviewing or landing, read [Choose checks](docs/conventions/testing.md#choose-checks).
- Never overlap Vitest in one checkout. When agents share a checkout, only the coordinator runs Vitest. Writers prepare tests and send the filters to the coordinator. Full local suites require [Pitchfork and a positive CPU budget](docs/conventions/testing.md#local-capacity).
- Report checks run, failures, and validation skipped.

## Packaging conventions

- For new packages or structural changes, follow [Package layout](docs/conventions/package-layout.md) for boundaries and source/test configs.
- Before changing manifests, imports, exports, dependencies, or prompt, skill or theme registration, or packing or publishing, read [Packaging and publishing](docs/conventions/package-layout.md#packaging-and-publishing).
- For dependency changes, run `pnpm install` before editing `.ts` files.
- For package changelog entries and release checks, follow [Package changelogs](docs/conventions/package-changelogs.md).

## Extension work

- Before changing event handlers, session state, mutable caches, module-level state, or state shared by tools and renderers, read [Events and sessions](docs/conventions/extension-runtime.md#events-and-sessions) for session isolation.
- Before changing settings, child or side runs, activity indicators, UI, or Bash hooks, read the relevant section of [Extension runtime](docs/conventions/extension-runtime.md).
- Before adding a tool or changing its guidance, parameters, results or renderers, read [Tool architecture](docs/conventions/tool-architecture.md). For renderers and visible custom messages or entries, also read [Tool rendering](docs/conventions/tool-rendering.md).
- Report tool failures by throwing from `execute()` or returning `isError: true` with structured failure data. Error text alone is success; valid zero-result searches are not failures.
- Import cycles can corrupt TypeBox schemas at module evaluation (`undefined` bindings), producing misleading "must have type 'object'" errors. Inspect the wire payload. `noImportCycles` is enforced; keep spec imports in leaf modules (`input.ts`, shared constants). `noImportCycles` counts `export ... from` re-exports, not `import type`; delete dead type re-exports rather than suppressing.

## Tests

- For a clear regression, treat existing test seams as pre-agreed when following `tdd`. Confirm new seams or ambiguous behavior with the user before writing tests.

- Before adding, changing, reviewing or removing tests, or changing shared config, public exports, state shapes or behavior-switching environment variables, follow [Testing](docs/conventions/testing.md) for coverage, mocks and verification.

## Local development

- Add fast checks to the `check` hook in `hk.pkl` for Land and CI. Pre-commit is read-only: on Biome or whitespace failure, run `mise exec -- hk fix`, review and stage.
- `.pi/supi/config.json` is tracked. For live settings probes, merge one key into it and restore it with `git checkout -- .pi/supi/config.json`; never overwrite the whole file.
- Use `pnpm exec jiti .scratch/<name>.mjs` for TS runtime probes. `.scratch/` is gitignored, and scripts outside the worktree resolve Pi packages from a global install instead of the workspace. Node `--experimental-strip-types` breaks on TS parameter properties here.
- Use `pnpm typecheck:ai` for project-reference builds, not ad-hoc `tsc --noEmit`.
- Use `pnpm exec biome check --write <files>` for safe fixes. For unused imports only, add `--unsafe --only=correctness/noUnusedImports`. Cap output with `--max-diagnostics=20` if the full check OOMs.
- Reproduce provider errors with `pi -p "Say ok" --model openai-codex/<model> --no-session`. Codex uses WebSockets under `transport: auto`; set `"transport": "sse"` in `~/.pi/agent/settings.json` to instrument HTTP.

## Release & tagging convention

- To release, follow the [release skill](.pi/skills/release/SKILL.md). Change versions only via `pnpm release:prepare`. Never move or delete tags.
- For the root changelog, commit user-visible changes (including shipped skills and docs) as `feat`/`fix`/`perf`.

## Agent skills

- Before changing a mirrored skill under `skills/<group>/` or its `.pi/skills/` link, read `packages/supi-skill-patches/CLAUDE.md`. Edit the patch, not the generated copy.
- GitHub Issues (`gh`) are the tracker; external PRs are not a triage surface. For issue operations and merging an external PR, see `docs/agents/issue-tracker.md`.
- Use triage vocabulary from `docs/agents/triage-labels.md`.
- For domain-model changes, follow `docs/agents/domain.md`; `GLOSSARY-MAP.md` links domain contexts and ADRs.
