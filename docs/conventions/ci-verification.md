# CI and release gates

## Verification policy

| Event | Checks | Release effects |
| --- | --- | --- |
| PR | jactionlint, Conventional Commits, Biome, TypeScript, skills, WASM consistency, test suite, both full cross-platform matrices | None |
| Ordinary main push | The PR checks | None |
| Release Commit pushed to main | The PR checks plus staged tarball verification | Tag/release creation, then npm publishing, only after verification succeeds |
| Manual CI run without inputs | Same release verification at the selected event commit | None |
| Manual `release_sha` retry | Same release verification at that Release Commit | Recover tag/release creation and publishing |
| Manual `publish_tag` retry | Same release verification at the existing release tag's commit | Retry npm publishing only |

PRs and ordinary pushes to `main` run every check except staged tarball verification, which stays a release gate. Work lands on `main` without a PR and is pushed in batches, so the push run is its first CI verification and covers only the pushed tip; a rebase-merged PR is verified again on `main`. The `servers` Vitest project runs only in the language-baseline job, where every server is provisioned.

## Workflow ownership

- `.github/workflows/ci.yml` owns checks, release-candidate verification, tag/release creation, and npm publishing.
- [Release preparation](release-preparation.md) creates Release Commits locally; no workflow maintains release branches or PRs.
- `.github/workflows/skills-sync.yml` retains the independent upstream-skill regeneration flow.
- Keep npm publishing in `ci.yml`: its filename is part of the existing npm trusted-publisher identity.
- `scripts/create-release.mjs` creates the Git tag and GitHub release explicitly at the verified SHA. The release body is the first `CHANGELOG.md` section at that commit.

## Planning and immutable checkouts

`scripts/ci-plan.mjs` emits one mode and an exact checkout SHA:

| Mode | Selection |
| --- | --- |
| `checks` | Any PR, or an ordinary main push |
| `full` | Release Commit on main, or manual full verification/retry |

The planner also emits `release=true` when tag/release creation is authorized.

- A Release Commit has the subject `chore: release X.Y.Z`, root `package.json#version` X.Y.Z, and a first `CHANGELOG.md` section for X.Y.Z with nonempty notes ([`scripts/release-candidate.mjs`](../../scripts/release-candidate.mjs)). Trust is write access to `main`; direct pushes and merged PRs are equivalent when the Release Commit is the pushed tip with its exact subject (direct push or rebase merge; the repository does not squash-merge).
- A pushed tip whose subject starts with `chore: release` but breaks any rule, such as `chore: release X.Y.Z (#N)`, fails planning; it never passes as an ordinary push.
- Only the newest Release Commit for a version on main may be tagged; earlier ones for the same version are superseded and fail planning and release creation.
- A version is consumed only by its tag. An existing tag at another commit fails planning; an existing tag at the candidate lets tag/release recovery finish. API errors fail planning.
- Every source check and published package uses the planner's SHA, including manual retries. A newer main commit is never substituted for a candidate or existing tag. Release/publishing tooling is checked out separately from the immutable workflow-event SHA, so retries of older candidates retain current safety policy without changing package contents.
- Public Extension Packages require shipped, structurally valid [package changelogs](package-changelogs.md). Development packing permits upcoming entries; release/tag validation and actual publication reject entries newer than the package version. No section is required for unchanged packages.
- Manual release/publish retries must use the workflow definition on `main`; their candidate must remain an ancestor of that main checkout. Version, checkout SHA, root manifest, and every public package version are validated before dependencies/npm access.
- Verification never uses path filtering: both language-baseline legs and every installer leg must pass.

## Release safety and concurrency

- The [GitHub ruleset](../../infra/README.md) requires only `verify`. Keep that job name stable and update its dependencies and result checks together. The `jactionlint` step of `hk.pkl` runs [jactionlint](https://github.com/jdx/jactionlint) with ShellCheck, both pinned in `.mise.toml`/`mise.lock` and configured in `.github/jactionlint.yaml`; run it locally with `pnpm workflow:lint`.
- `verify` requires successful planning, the landing checks (`conventional-commits`), workspace checks, and both matrices in both modes. Missing/unknown modes, missing results, cancellations, and skips fail verification.
- Tagging requires a successful full gate and a Release Commit candidate. Publishing requires that gate plus successful release creation, or an explicitly selected existing tag on a manual retry. Manual verification without inputs never releases.
- Immediately before tagging, revalidate the candidate's checkout, package versions, Release Commit rules, ancestry on main, and first changelog entry.
- Existing tags are never moved. Annotated tags are peeled to their commit. An existing tag at another SHA, a draft/mismatched release, or an API failure blocks release creation. Tag-only/fully-created releases can be recovered without deleting or recreating a tag/release.
- A newer PR update or ordinary main push cancels the superseded run, so a quick series of pushes verifies only its newest tip. Pushes whose tip subject starts with `chore: release` and manual runs each get their own concurrency group; nothing replaces a queued verification candidate. Creation serializes by version; npm publishing uses one cross-version concurrency group because packages share dist-tags. GitHub concurrency is not a durable FIFO: newer arrivals can replace pending publication jobs; retry their tag explicitly if needed.
- npm resolves whether a newer stable package version exists. Stable releases with no newer version publish with `--tag latest`; older recovery and prereleases use a version-specific `release-<version>` tag and never move `latest` backwards. Registry failures other than an explicit E404 block publication. Already-published versions are skipped.

## Manual operations

Full verification without publishing:

```bash
gh workflow run ci.yml --repo mrclrchtr/supi --ref main
```

Retry a Release Commit after transient check or tagging failures, even if main has advanced:

```bash
gh workflow run ci.yml --repo mrclrchtr/supi --ref main -f release_sha=<40-char SHA>
```

For failures caused by code, fix main and re-prepare the same version instead; see [Release preparation](release-preparation.md#recovery).

Retry publishing an existing, non-draft GitHub release:

```bash
gh workflow run ci.yml --repo mrclrchtr/supi --ref main -f publish_tag=v1.2.3
```

- Select only one retry input. Use the real Release Commit SHA or tag; do not delete/recreate releases or move tags.
- Re-running an older Actions run retains its original workflow definition. Dispatch the current workflow on main to use the new flow.
- The publisher skips package versions already on npm. A missing package blocks the entire publish job before any npm write. Follow [New packages](release-preparation.md#new-packages) to bootstrap the verified artifacts before retrying.

## Runner policy

- All jobs use free GitHub-hosted runners (`ubuntu-latest`, `macos-latest`, `windows-latest`); the repository is public, so standard runner minutes cost nothing. Larger runners are billed even for public repositories; do not use them.
- `ci.yml` ignores `pull_request` `edited` events so title and body edits do not rerun every check. PR titles are not validated: the repository only rebase-merges, so a title never becomes a commit subject.
- `conventional-commits` runs the checks of `devkit land` ([devkit CI reference](https://github.com/mrclrchtr/devkit/blob/main/docs/reference/ci.md)): `devkit commits check` runs the `commit-msg` hook on each message of a PR or push and the gitleaks `pre-push` hook over the range, then `hk check --all` runs the top-level `steps` and the `check` hook of `hk.pkl` (Biome, jactionlint, docs links, package changelog history, TypeScript, skills, declaration sizes, WASM consistency, and `pnpm test:ai`). A further fast check goes into that `check` hook, not into a job of its own. The changelog commit-msg steps read staged changes and pass under `devkit commits check`, so the job also runs `scripts/changelog-commit-type.mjs` over the range. The job's step comments in `.github/workflows/ci.yml` describe the range and tool setup.
- `workspace-checks` validates release metadata and, in `full` mode, the staged package tarballs; in `checks` mode it installs nothing.
- Only pushes and manual runs save Actions caches; PR runs restore them. A PR cache is scoped to its merge ref and serves no later run, and the repository cache limit evicts the least recently used entries. The workspace setup (`.github/actions/setup-pnpm`) caches no pnpm store: the frozen install takes 3–9 s without it, while restoring and saving the store cost more than that.
- Language-baseline provisioning caches three installs by OS and architecture: the LLVM members it needs (clangd, clang drivers, builtin and libc++ headers), JDTLS, and the compiled gopls binary. `ci-env.mjs` derives the cache key from their pins only, so other pin changes keep the cache. The job saves the cache right after provisioning, so a failing test run still keeps it. A completion marker prevents reusing an interrupted install; basedpyright, the Rust toolchain, and rust-analyzer are provisioned fresh because restoring them would take as long as installing them.
- The language-baseline job runs its independent setups (workspace dependencies, Java, Go, server cache restore) as one `parallel` step group. Steps inside the composite `setup-pnpm` action cannot run in parallel themselves.
- To reproduce a language-baseline failure locally, install the pinned servers with `node scripts/language-baseline/provision.mjs --local <dir> [--only jdtls,gopls]` and source the `<dir>/env.sh` it writes. It names the Java and Go versions the selected servers need; CI runs the same script without options.
- Both language-baseline legs sample the runner's CPU load every five seconds (`scripts/language-baseline/runner-load.mjs`, a `background` step) and print busy cores per sample plus the average in the "Show runner load samples" step. Read it before changing `maxWorkers` of the `servers` project or the acceptance suite: sustained samples near the core count mean the runner is saturated.
- Language acceptance retains Linux and macOS. Installer verification retains Linux, macOS, Windows, and the minimum Node runtime, including the skill-patch line-ending regression.
- npm publishing uses the official GitHub-hosted `ubuntu-latest` runner for trusted publishing, for automatic releases and manual retries.

## Dependency maintenance

- The `terraform` group updates the OpenTofu CLI and GitHub provider together. Refresh the provider lock with `pnpm terraform:lock` after a pin change.
- Routine Renovate minor, patch, pin, and digest updates share a group unless a later dedicated-group rule applies. Existing schedules and routine automerge remain enabled.
- npm major, minor, and patch updates must be at least 7 days old before Renovate proposes them. Strict internal checks and required release timestamps prevent missing metadata from bypassing the cooldown.
- `.mise.toml` is the single source of the Node.js version for local development and CI: workflows read it through `node-version-file`, and Renovate's `mise` manager updates it. Only the installer job sets an explicit version, the `engines.node` minimum.
- npm-managed language-baseline packages (TypeScript, TLS, the TS6 wrapper) and pnpm are pinned only in the root `package.json` and lockfile; the frozen install enforces them. `scripts/language-baseline/pins.json` pins only toolchains and servers that npm does not manage, so Renovate npm updates cannot leave it stale.
- Security-alert PRs bypass Renovate's cooldown but require manual merge. pnpm's install-time cooldown still applies, so a security PR for a release younger than 7 days fails its lockfile update with `ERR_PNPM_NO_MATURE_MATCHING_VERSION`. Once the release is 7 days old, tick the PR's rebase/retry box or regenerate the lockfile on `main`; an urgent fix before then needs a reviewed, version-specific `minimumReleaseAgeExclude` exception rather than disabling the policy globally. Remove the exception when the excepted version leaves the lockfile.
- GitHub Actions digest and digest-pin changes require manual merge: release timestamps cannot reliably age a moved tag. Upstream skills remain separate and manually reviewed; Pi updates wait in the Dependency Dashboard until approved and remain manually upgraded.
- `pnpm-workspace.yaml` enforces the same 7-day cooldown for direct and transitive npm packages, including frozen-lockfile installs and lockfile maintenance. Resolution fails rather than accepting too-new versions or missing publication dates.
- pnpm rejects publisher-trust downgrades, verifies locked packages against the install policy, blocks exotic transitive sources, and rejects unreviewed dependency build scripts. Keep the existing explicit build allowlist; do not enable all builds.
- Save new dependencies as exact versions; published packages ship no lockfile, so runtime `dependencies` must be exact too. Renovate's `:pinAllExceptPeerDependencies` keeps updates exact. Root Pi dev dependencies are pinned; published Pi peer ranges remain `*`. Release-age exceptions must identify reviewed versions, not entire packages.
