---
name: setup-devkit
description: "Set up a repository on the devkit standard, or align an existing one with it."
disable-model-invocation: true
compatibility: Requires Git and mise. A repository with package.json uses pnpm, Bun, or npm; one without, such as a Gradle or Maven project, gets Node.js from mise.
---

# Set up devkit

Bring the repository onto the devkit standard: a new one gets each area's target state; an existing one keeps its own tools and checks and loses only what the standard replaces. Out of scope: glossary and ADR conventions, and shared skills.

devkit's reference has the details, one file per topic. The `docs/reference/` paths below are devkit's, not this repository's: read them under <https://github.com/mrclrchtr/devkit/tree/main>, or under `node_modules/@mrclrchtr/devkit/` once area 3 has installed devkit there. `<pm> exec devkit` below runs the repository's devkit: `pnpm`, `bun`, or `npm` is its package manager; in a repository without `package.json` it stands for `mise exec -- devkit`.

## 1. Survey

**Before the survey:** if the repository has a local `main` branch, run `git merge --ff-only main`. If the branches have diverged, ask the maintainer whether to rebase onto `main`; stop if they decline. On any other failure, stop and report the error.

Start the survey only when `HEAD` contains the tip of `main` or there is no local `main` branch.

Read each area's files below and record its state: *matches*, *missing*, or the list of deviations. Record also the repository's start: no Git repository (then there are no tracked files to scan for area 4), a trunk named `main`, or another trunk name; whether `origin` is on GitHub; and whether `package.json` exists.

Done when every area has a state, the start is recorded, every step, hook, rule, and script the standard would remove or replace is named with what it does, and every index-only step and gitleaks finding (area 4) is named. For area 5, record each test or script that reads the local Renovate configuration and the settings it needs.

## 2. Show and ask

Show one table: area, current state, target state, and what is removed or replaced; below it, each gitleaks finding with file, rule, and its release. Then ask the maintainer, one area at a time, before any change that removes or replaces existing behavior; an addition needs no question. Name the replacement each time, as `docs/reference/hook-baseline.md` lists it, and each rule or step of the repository that has none.

Ask also before any area:

- **Another trunk name.** devkit needs `main`: rename the branch in step 3 (`git branch -m <trunk> main`; the maintainer moves the remote's default branch), or stop and report.
- **No `package.json`.** Does the repository get one, and with which package manager, or does it stay without, as a Gradle or Maven project does? Areas 2, 3, 4, and 7 follow the answer.

Done when every area with a removal or replacement, and each question above that applies, has an answer.

## 3. Apply

A directory without a Git repository first gets `git init -b main`; an agreed trunk rename comes first too. Then apply the accepted changes area by area, in the order below: each needs the ones before it. Commit each area on its own, following the repository's commit conventions.

Done when each area passes its check, or its check cannot run here and is open (step 4).

## 4. Report

Report per area: changed, kept by the maintainer's answer, or already matching, and the output of each check. Name each check that could not run as open, with what runs it later.

## Areas

### 1. mise

Target, in the repository's mise configuration (`mise.toml` or `.mise.toml`; a repository without one gets `mise.toml`):

- `[settings] minimum_release_age = "7d"`.
- `[tools]` pins `hk` and `gitleaks` to exact versions: an existing pin, or what `mise latest <tool>` prints once the release age is set. `hk` needs 2.15.0 or newer: when the existing pin or `mise latest hk` is older, pin `hk = "2.15.0"`. An exact version installs despite `minimum_release_age`. A gitleaks from another source, such as an npm package, moves to mise.
- The task that installs the Git hooks:

  ```toml
  [tasks.hooks]
  description = "Install git hooks (via hk, using mise)"
  run = "hk install --mise"
  ```

The project's other tools stay the repository's choice.

Check: `mise trust && mise install` succeeds (it also updates an existing `mise.lock`), and `mise exec -- hk --version` prints 2.15.0 or newer. Run `mise run hooks` after area 4.

### 2. Package manager cooldown

Target: packages install only after 7 days, except `@mrclrchtr/devkit`, which Renovate proposes without a cooldown.

- pnpm, in `pnpm-workspace.yaml` (minutes): `minimumReleaseAge: 10080` and `'@mrclrchtr/devkit'` in `minimumReleaseAgeExclude`.
- Bun, in the `[install]` table of `bunfig.toml` (seconds): `minimumReleaseAge = 604800` and `"@mrclrchtr/devkit"` in `minimumReleaseAgeExcludes`.
- Another package manager: report that the standard has no setting for it.
- A repository that gets its first `package.json` in area 3: the setting of the package manager chosen in step 2.
- Without `package.json`: nothing to set; Renovate's cooldown covers the mise tools.

Keep the repository's other excludes. Check: area 3 installs the current devkit even when it is younger than 7 days.

### 3. `@mrclrchtr/devkit`

Target: a devDependency at the exact current version (`npm view @mrclrchtr/devkit version`): `pnpm add -D --save-exact`, `bun add -d --exact`, or `npm install -D --save-exact`.

A repository that gets its first `package.json` here pins its runtime and package manager first, in `[tools]` of the mise configuration at what `mise latest <tool>` prints: `node` (22.12.0 or newer) and `pnpm` or `bun`; npm comes with `node`. Then it runs `mise install` and the install command through `mise exec --`. An existing repository keeps how it provides them.

A repository that stays without `package.json` (step 2): `[tools]` in the mise configuration pins `node` (an existing pin, or an exact version 22.12.0 or newer) and `"npm:@mrclrchtr/devkit"` at the exact current version, followed by `mise install`; see `docs/reference/hook-baseline.md`, section "Without package.json".

`devkit.toml` holds only values that differ from the defaults; `docs/reference/configuration.md` lists the keys. Without such values there is no file.

Check: `<pm> exec devkit` prints the usage with the command list; without `package.json`, `mise exec -- devkit --version` prints the pinned version.

### 4. `hk.pkl` on the Hook Baseline

Target: a normal hk configuration that imports the Hook Baseline, the released Pkl package `devkit`. The baseline's steps and hooks are in `docs/reference/hook-baseline.md`. Take the highest `pkl-vX.Y.Z` tag by version sort; a repository without `package.json` needs 2.2.0 or newer, so stop and report when the highest is older:

```sh
git ls-remote --tags --refs https://github.com/mrclrchtr/devkit.git 'pkl-v*' | sed 's|.*refs/tags/||' | sort -V | tail -1
```

```pkl
amends "hk:/Config.pkl"

import "package://github.com/mrclrchtr/devkit/releases/download/pkl-vX.Y.Z/devkit@X.Y.Z#/hk.pkl" as devkit

steps = (devkit.steps) {
  // The repository's own steps, and overrides of baseline steps.
}

hooks = (devkit.hooks("<frozen install command>")) {
  // The repository's own hooks and hook steps, such as `check`.
}
```

Moving an existing file onto it:

- **hk's URIs.** `hk:/Config.pkl` and `hk:/Builtins.pkl` replace the `package://github.com/jdx/hk/...` URLs; the module needs the same URIs.
- **Own steps stay**, with their comments. Shared pre-commit steps go into `steps`, which hk runs in `pre-commit`, `fix`, and `check`; a step for one hook only goes into that hook's `steps`. hk's top-level settings such as `exclude` and `env` stay.
- **Baseline steps leave the file**: every step and hook setting that `docs/reference/hook-baseline.md` lists, including the repository's install steps in `post-checkout`, `post-merge`, and `post-rewrite`, whatever their names. A parameter the repository changed stays as an override inside `(devkit.steps) { ... }`, for example `["check-added-large-files"] { exclude = List("fixtures/**") }`; a spread such as `...devkit.steps` followed by the same key fails.
- **Replaced tools**: `docs/reference/hook-baseline.md` lists what the baseline replaces in an existing repository. Remove them only after the maintainer's yes in step 2, together with their configuration files and dependencies. gitleaks scans the staged content at commit time and, in the baseline's `pre-push` hook, the commits of a push; area 7 runs that hook in CI. A `pre-push` hook of the repository's own goes into the `(devkit.hooks(...))` amend.
- **gitleaks findings.** gitleaks has more rules than `detect-private-key`, so an existing repository has false positives: test fixtures, placeholders, IDs. Scan the tracked files in the survey; `gitleaks dir .` alone also reads ignored files:

  ```sh
  tmp=$(mktemp -d) && git checkout-index -a --prefix="$tmp/" && mise exec -- sh -c 'cd "$1" && gitleaks dir . --no-banner --redact -v' _ "$tmp"
  ```

  A real secret is removed and rotated. Release each false positive in `.gitleaks.toml` with `[extend] useDefault = true`: an `[[allowlists]]` entry with `targetRules` set to the rules it reports, or a `gitleaks:allow` comment on the line. Scope `paths` to the file or directory of the finding, not to a parent that also holds the repository's own files. An entry with `paths` and no `targetRules` turns off every rule for those files, including the `private-key` rule that `detect-private-key` applied. The scan reads the index: stage `.gitleaks.toml` before scanning again. Findings in the history need no release, since the baseline scans only new commits.
- **Index-only steps.** A step that reads only the index (`git diff --cached`, a `--staged` flag, `git.staged_files`) checks nothing, or fails, in `hk check --all` and in `devkit land`'s range run, where nothing is staged. Ask the maintainer in step 2 which way it goes:
  - its tool runs on `{{files}}` in `steps`: every run checks the right files, but a commit checks their working-tree version, not the staged one. If the tool rejects unsupported files when named explicitly, as some formatters do, set `glob` to match only the file types it handles;
  - a script of the repository's own reads `HK_FROM_REF`: empty, it reads the index; set, it reads `git diff "$HK_FROM_REF...$HK_TO_REF"`, since hk selects the files from the merge base;
  - it moves into the `pre-commit` hook's own `steps` with `step_condition = "from_ref == ''"`: land and CI skip it.

  The baseline's `gitleaks` step stays: it scans the staged content, and its `pre-push` hook scans the range.
- **Install command**: the frozen install of the lockfile, the same table as `devkit worktree add`. Keep the flags of an existing frozen install command, such as `--no-progress`.

  | Lockfile | Install command |
  | --- | --- |
  | `pnpm-lock.yaml` | `pnpm install --frozen-lockfile` |
  | `bun.lock`, `bun.lockb` | `bun install --frozen-lockfile` |
  | `package-lock.json` | `npm ci` |
  | none, without `package.json` | `devkit.hooks(null)`: no install hooks |

Check, all through `mise exec --`:

1. `hk validate --deny-warnings` exits 0.
2. `hk run pre-commit --all --plan` lists the repository's own steps and the baseline's, and none of the removed ones.
3. With a change staged, `hk run pre-commit` passes.
4. A message file with `ci!: test` makes `hk run commit-msg <file>` fail; `feat: test` passes.
5. `hk run pre-push --from-ref HEAD~1 --to-ref HEAD` runs the baseline's `gitleaks` step and passes.
6. `mise run hooks` installs the Git hooks (hk records them as `hook.hk-*` entries of the Git config, not in `.git/hooks`), including `hook.hk-pre-push`; `git commit --allow-empty -m 'ci!: test'` then fails in the commit-msg hook.
7. No step in `steps` reads only the index, except the baseline's `gitleaks`: a passing run does not show a step that checked nothing.
8. `hk check --all` passes.
9. With area 4 committed, `hk run pre-commit --check --from-ref HEAD~1 --to-ref HEAD` passes.

### 5. Renovate

Target: `renovate.json` or `renovate.jsonc` in `.github/` extends `github>mrclrchtr/devkit`. Keep either file in place. Move a configuration from another location (such as a root `.renovaterc`) into `.github/` as `renovate.json`, or `renovate.jsonc` for comments.

During the survey, find tests and scripts that read the local configuration (for example, `rg --hidden -l -g '!.git' 'renovate\.json'` or `git grep --untracked -l 'renovate\.json'`; also search for the current filename if different). Keep each setting they read locally, even if the preset supplies it. For the rest, compare with <https://raw.githubusercontent.com/mrclrchtr/devkit/main/default.json>: remove only settings, rules, and custom managers the preset already contains with the same effect.

Check: from the repository root, `npx --yes --package renovate -- renovate-config-validator --strict` passes. Without a filename the validator checks repository rather than global configuration.

### 6. Agent workflow

Target, in `AGENTS.md` or `CLAUDE.md`, whichever the repository has (`AGENTS.md` when it has neither):

- Work in a Numbered Worktree: `<pm> exec devkit worktree add`; in an existing one, first `git merge --ff-only main`.
- Before landing, run the code-review skill on the branch against `main`.
- Land with `<pm> exec devkit land --expect <n> -- "mise exec -- hk check --all --quiet"`: the same check as CI (area 7). A further check of the landing goes into the `check` hook of `hk.pkl`, not onto this command line.

A worktree or landing script of the repository's own is replaced only after step 2 listed what it does beyond `devkit worktree add`, `devkit worktree remove`, and `devkit land`, and the maintainer agreed; commands it runs in a new or removed worktree map to `setup` and `teardown` in `devkit.toml` (`docs/reference/worktree.md`).

Check: `<pm> exec devkit worktree add` creates `<repository>-wtN` with the dependencies installed, if any; remove it with `<pm> exec devkit worktree remove <N>` from the main checkout.

### 7. CI

Target: one GitHub Actions job on every pull request and push to `main` runs the landing's checks, as in `docs/reference/ci.md`: checkout with `fetch-depth: 0`, mise, the frozen install (none without `package.json`), then

- `mise exec -- <pm> exec devkit commits check --from "$FROM_SHA" --to "$TO_SHA"` (without `package.json`: `mise exec -- devkit commits check ...`), which runs the `commit-msg` hook on every message and the `pre-push` hook (the secret scan) over the range;
- `mise exec -- hk check --all`.

Map each existing CI job:

- A check that the landing's check runs (lint, format, typecheck, fast tests, workflow lint) moves into the `check` hook or the top-level `steps` of `hk.pkl`, and its CI job or step goes; CI runs it through `hk check --all`.
- A commit-message check in CI (commitlint over a range, a shell loop over the commits) goes; `devkit commits check` replaces it.
- A secret scan of the repository's own goes once `devkit commits check` runs.
- A job that needs its own environment (an operating-system matrix, a database, end-to-end tests, a deployment, a release) stays.

Keep the repository's action pins, runners, and job names; a job name that a branch ruleset requires as a status check stays, or the ruleset changes with it.

Check: in a pull request, both steps run and pass, and the job log of `devkit commits check` shows `✓ The pre-push hook accepts`. Without an `origin` on GitHub, the workflow is still created and the check stays open (step 4).
