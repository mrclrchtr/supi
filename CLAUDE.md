# CLAUDE.md

Pi loads SuPi TypeScript extensions from this session's working tree; no build step. After edits, `/reload` or restart Pi.

## Development status

SuPi is released on npm and follows semver with one shared version. Breaking changes to APIs, commands, config, and extension behavior are allowed when they improve design, but each needs a major release, a `BREAKING CHANGE` commit footer, and a migration step in the affected package changelog. Retired packages are removed from the workspace, marked removal-only in the installer catalog, and deprecated on npm (`npm deprecate`).

## Development model

Trunk-based: `main` is the only long-lived branch and every commit on it must be releasable.

- Work in a numbered worktree on its own branch: `pnpm exec devkit worktree add` creates `supi-wtN` beside the main checkout with the dependencies installed; `pnpm exec devkit worktree remove <N>` from another checkout deletes it. In an existing worktree, first `git merge --ff-only main`. Use `pnpm exec devkit worktree list` to find checkouts and `pnpm exec devkit status` to inspect the current one.
- If installation fails, fix the cause and run `pnpm exec devkit worktree setup` in the new worktree. If devkit was not linked yet, stay there and run the original checkout's `node_modules/.bin/devkit` by absolute path with `worktree setup`.
- Seek independent design review before implementing architecture decisions that are expensive to reverse.
- Land finished work yourself with `pnpm exec devkit land --jsonl --compact --expect <n>` from the branch worktree. Use the default automatic rebase. For multiple commits, add `--each "<fast check>"` (e.g. `pnpm typecheck:ai`): CI checks only the tip. If landing fails, stop and report.
- Before landing, assess the combined change from the edits and check results already in context. Fill gaps with a diff summary and selected hunks.
- Choose review by risk, including for `implement` tasks. Run the `code-review` skill against the merge base with local `main` on request or for substantial non-mechanical changes, architecture changes, complex interactions or costly failure modes (e.g. concurrent session writes, installer migrations, breaking tool APIs). Let the skill select the review axes even without an issue. Resolve findings before landing.
- A clean rebase needs no second review. If the rebase conflicts, review the resolution before landing again.
- Run checks that a rebase can invalidate inside Land. If review or external checks depend on the exact base, run `land --plan --expect <n>` first (with `--each` for multiple commits), then run the applicable review and checks. Land with `--no-rebase` instead of `--each`. If `main` moves, repeat the plan and any affected review or checks.
- For a read-only preview use `--dry-run`, not `--plan`. See `pnpm exec devkit land --help` and `node_modules/@mrclrchtr/devkit/docs/reference/land.md` for details. Add fast checks to the `check` hook in `hk.pkl` so CI runs them too.
- Prefer [devkit](https://github.com/mrclrchtr/devkit) commands over ad-hoc scripts or `gh`. Propose fixes for landing friction in devkit, which we maintain across repositories.
- The maintainer pushes `main`. Push only in the release process, or to a separate remote branch that the work needs, such as research or prototype results.
- Unfinished work on `main` stays unreachable for users: not registered as a tool, command, setting, or event handler, not exported through `./api` or `./extension`, and absent from READMEs and package changelogs. Tests may reach it. When a feature cannot be hidden this way, propose a feature-flag system before landing it.

## Devkit

Run `pnpm exec devkit <command>`. See `pnpm exec devkit --help` for all commands and `pnpm exec devkit <command> --help` for options.

| Command | Use it to |
| --- | --- |
| `doctor` | Diagnose tools, hooks and GitHub access. Add `--standard` to compare repository settings and versions. |
| `status`, `worktree list` | Check overlapping changes, the Land lock and sibling worktrees. |
| `worktree add`, `worktree setup`, `worktree remove` | Create a checkout, retry setup or remove a landed checkout. |
| `land`, `land stats` | Land on local `main` or investigate slow landings. |
| `capacity status`, `capacity stats` | Inspect the local queue or compare past CPU reservations and usage. |
| `commit-msg`, `commits check` | Validate one message file or check messages and secrets across a commit range. |
| `docs links` | Check Markdown links and repository paths. |
| `github run watch`, `github run failures`, `ci stats` | Follow CI, inspect failures or compare job and step timings. |
| `github issues publish` | Publish approved sub-issues in dependency order (see [issue tracker](docs/agents/issue-tracker.md)). |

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
- Choose the smallest check that catches the likely failure. During development, run focused tests and affected package typechecks. For docs, specs, skills or automation policy, validate the affected content or syntax.
- After changing shared types or interfaces, run `pnpm typecheck:ai` as soon as the change is coherent. When integrating parallel agent work, check the combined changes with Biome, typecheck and focused tests before review.
- Validate config syntax migrations with the tool that reads the config. For pnpm, check that the lockfile diff contains only expected metadata changes and no dependency resolution changes, then run `pnpm install --frozen-lockfile`.
- Never overlap Vitest runs in one checkout. For capacity reservations and cross-worktree concurrency, follow the [local capacity pilot](docs/conventions/testing.md#local-capacity-pilot). `pnpm test:ai` includes the policy tests but excludes `servers`. Both `devkit land` and `pnpm verify:ai` run `hk check --all`, including typechecks and `pnpm test:ai`.
- Run full verification for changes to shared APIs, cross-package behavior, resolved dependencies, packaging, publishing or shared build/test behavior, or when focused checks leave the scope of impact unclear. Always honor explicit verification requests.
- When landing, let `land` run the fast checks once. For full verification, also run `pnpm test:servers:ai` and `pnpm pack:verify` before landing.
- Without landing, use `pnpm test:policy:ai` for localized code or test changes and `pnpm verify:ai` for full verification.
- Include `pnpm test:servers:ai` for changes to `supi-lsp`, the Code Intelligence LSP substrate or a `code_*` `structuredContent` shape. For platform-dependent server behavior (file watching, paths), also run `node scripts/linux-servers-test.mjs -- <vitest filters>` (Docker).
- Report checks run, failures, and validation skipped.

## Packaging conventions

- For new packages or structural changes, follow [Package layout](docs/conventions/package-layout.md) for boundaries and source/test configs.
- Before changing manifests, imports, exports, dependencies, or prompt, skill or theme registration, or packing or publishing, read [Packaging and publishing](docs/conventions/package-layout.md#packaging-and-publishing). Use staging, never direct `pnpm pack`.
- For dependency changes, run `pnpm install` before editing `.ts` files.
- For package changelog entries and release checks, follow [Package changelogs](docs/conventions/package-changelogs.md).

## Extension work

- Before changing settings, event handlers, session state, child or side runs, activity indicators, UI, or Bash hooks, read the relevant section of [Extension runtime](docs/conventions/extension-runtime.md).
- Before adding a tool or changing parameters, results or renderers, read [Tool architecture](docs/conventions/tool-architecture.md). For renderers and visible custom messages or entries, also read [Tool rendering](docs/conventions/tool-rendering.md).
- Report tool failures by throwing from `execute()` or returning `isError: true` with structured failure data. Error text alone is success; valid zero-result searches are not failures.
- Import cycles can corrupt TypeBox schemas at module evaluation (`undefined` bindings), producing misleading "must have type 'object'" errors. Inspect the wire payload. `noImportCycles` is enforced; keep spec imports in leaf modules (`input.ts`, shared constants). `noImportCycles` counts `export ... from` re-exports, not `import type`; delete dead type re-exports rather than suppressing.

## Tests

- For a clear regression, treat existing test seams as pre-agreed when following `tdd`. Confirm new seams or ambiguous behavior with the user before writing tests.

- Before adding, changing, reviewing or removing tests, or changing shared config, public exports, state shapes or behavior-switching environment variables, follow [Testing](docs/conventions/testing.md) for coverage, mocks and verification.

## Local development

- `hk.pkl` builds on the devkit Hook Baseline. The pre-commit hook is read-only: on a Biome or whitespace failure, run `mise exec -- hk fix`, review, and stage. The pre-push hook only scans the pushed commits with gitleaks; CI on `main` is the first full verification. Branch checkouts, merges (including `git pull`), and rebases run `pnpm install --frozen-lockfile`.
- `.pi/supi/config.json` is tracked. For live settings probes, merge one key into it and restore it with `git checkout -- .pi/supi/config.json`; never overwrite the whole file.
- Use `pnpm exec jiti .scratch/<name>.mjs` for TS runtime probes. `.scratch/` is gitignored, and scripts outside the worktree resolve Pi packages from a global install instead of the workspace. Node `--experimental-strip-types` breaks on TS parameter properties here.
- Use `pnpm typecheck:ai` for project-reference builds, not ad-hoc `tsc --noEmit`.
- Auto-fix unused imports with `pnpm exec biome check --write --unsafe <files>`; cap output with `--max-diagnostics=20` if the full check OOMs.
- Reproduce provider errors with `pi -p "Say ok" --model openai-codex/<model> --no-session`. Codex uses WebSockets under `transport: auto`; set `"transport": "sse"` in `~/.pi/agent/settings.json` to instrument HTTP.

## Release & tagging convention

- To release, follow `.pi/skills/release/SKILL.md` ([release preparation](docs/conventions/release-preparation.md)). Versions change only through `pnpm release:prepare`.
- CI creates one `vX.Y.Z` tag and GitHub release per Release Commit (`chore: release X.Y.Z` on main), not per-package tags. Never move or delete tags.
- Root and every non-private package share the version. Private `supi-test-utils` and `supi-skill-patches` are outside lockstep.
- Commit type decides root changelog inclusion: commit user-visible changes, including shipped skills and docs, as `feat`/`fix`/`perf` ([release preparation](docs/conventions/release-preparation.md) § Decisions, "Draft source").

## Agent skills

- GitHub Issues (`gh`) are the tracker; external PRs are not a triage surface. For issue operations and merging an external PR, see `docs/agents/issue-tracker.md`.
- Use triage vocabulary from `docs/agents/triage-labels.md`.
- For domain-model changes, follow `docs/agents/domain.md`; `GLOSSARY-MAP.md` links domain contexts and ADRs.
