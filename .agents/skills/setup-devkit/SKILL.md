---
name: setup-devkit
description: "Set up or update devkit and propose migrations from the release notes."
disable-model-invocation: true
compatibility: Requires Git with `git hook run` and mise. A repository with package.json uses pnpm, Bun, or npm; one without, such as a Gradle or Maven project, gets Node.js from mise.
---

# Set up devkit

Bring the repository onto the devkit standard: a new one gets each area's target state; an existing one keeps its own tools and checks and loses only what the standard replaces. Out of scope: glossary and ADR conventions, and shared skills.

devkit's reference has the details, one file per topic. The `docs/reference/` paths below are devkit's, not this repository's: read them under <https://github.com/mrclrchtr/devkit/tree/main>, or under `node_modules/@mrclrchtr/devkit/` once area 3 has installed devkit there. `<pm> exec devkit` below runs the repository's devkit: use `pnpm exec devkit`, `bun x --no-install devkit`, or `npm exec -- devkit` to pass options to devkit; in a repository without `package.json` it stands for `mise exec -- devkit`.

**Evidence throughout setup:** Capture verbose output (stdout and stderr) and save the command's exit status before filtering. A successful filter cannot make a failed check pass. Select evidence from the original output, then limit what you display to 500 characters per line and 8 KiB per output. Recover missing details from the original in smaller slices. Summarize configuration by field and release notes by version and impact, keeping every required version, migration and removal check.

## 1. Survey

**Before the survey:** if the repository has a local `main` branch, run `git merge --ff-only main`. If the branches have diverged, ask the maintainer whether to rebase onto `main`; stop if they decline. On any other failure, stop and report the error.

Once `HEAD` contains local `main` (or there is no local `main`), record the starting state before the survey. In a Git worktree, run the installed devkit's `status` once if available. Use the local executable (`node_modules/.bin/devkit` or the already installed mise tool); never fetch or install it for this check. Record commits ahead of local `main` separately from uncommitted changes, even when the worktree is clean. Use `git status --short` and, when both refs exist, `git log --oneline main..HEAD` to fill gaps. Keep this prior work separate from setup commits and landing decisions.

If devkit is already installed, check its `doctor --help` without fetching or installing it. When it lists `--standard`, run `<pm> exec devkit doctor --standard` once. Reuse its version targets and findings for areas 1–6, keeping newer pins. Read the report even on exit 0: verify unavailable evidence (`?`) and fill gaps manually. If the command is absent or fails, survey manually as below. In either case, inspect custom behavior, release notes and migration impact yourself; hook registration alone does not prove what runs.

For each remaining check, select the relevant keys or sections first (for example, just `[install]` in `bunfig.toml`). Use an available parser or read the range between section headings. Expand only to resolve a question, following references into scripts and shared configuration.

Record each area's state: *matches*, *missing*, or the list of deviations. Record also the repository's start: no Git repository (then there are no tracked files to scan for area 4), a trunk named `main`, or another trunk name; whether `origin` is on GitHub; and whether `package.json` exists.

Check versions on every run, even for exact pins. Compare the repository's versions (use the lockfile for ranges) with the targets in areas 1, 3 and 4: `hk`, `gitleaks`, `@mrclrchtr/devkit` and the Hook Baseline. Resolve each target once. Treat only older versions as upgrades.

For each upgrade, read the release notes for every version after the current one through the target, including intermediate releases. Use [devkit releases](https://github.com/mrclrchtr/devkit/releases) (`vX.Y.Z` for npm, `pkl-vX.Y.Z` for the Hook Baseline), [hk releases](https://github.com/jdx/hk/releases) and [gitleaks releases](https://github.com/gitleaks/gitleaks/releases). Check breaking changes, deprecations and new requirements against the repository. If a version or release notes cannot be verified, flag the gap and defer the affected upgrade and changes that depend on it.

Record evidence for the optional features in area 6. In step 2, propose only those that fit the repository and ask before enabling each one. Declining an optional feature does not block the upgrade.

Done when every version comparison and upgrade impact is recorded, every area has a state, the start is recorded, every step, hook, rule, and script the standard would remove or replace is named with what it does, and every index-only step and gitleaks finding (area 4) is named. For area 5, record each test or script that reads the local Renovate configuration and the settings it needs. For area 7, account for every job, including why each exception stays.

## 2. Show and ask

Show one table: area, current state, target state, and what is removed or replaced; below it, each gitleaks finding with file, rule, and its release. Include current → target versions. For each upgrade, link the relevant notes and either propose a migration (affected files, edits and verification) or state why none is needed.
Then ask the maintainer, one area at a time, before each migration or change that removes or replaces existing behavior. Defer upgrades that require a declined migration. Name the replacement each time, as `docs/reference/hook-baseline.md` lists it, and each rule or step of the repository that has none.

Ask also before any area:

- **Another trunk name.** devkit needs `main`: rename the branch in step 3 (`git branch -m <trunk> main`; the maintainer moves the remote's default branch), or stop and report.
- **No `package.json`.** Does the repository get one, and with which package manager, or does it stay without, as a Gradle or Maven project does? Areas 2, 3, 4, and 7 follow the answer.

Done when every migration, every area with a removal or replacement, and each question above that applies, has an answer.

## 3. Apply

A directory without a Git repository first gets `git init -b main`; an agreed trunk rename comes first too. Apply the accepted changes in order. Skip deferred upgrades and changes that depend on them.

For each area, apply its changes (including the surveyed pins, affected lockfiles and approved migrations), then run its checks. Stage only that area's changes, including lockfile updates from the checks. For checks that read the index, stage the inputs first. Verify the staged diff before committing. Commit each changed area separately, following the repository's commit conventions. Run checks marked **after commit** before starting the next area. Area 3's install verifies area 2; area 7's CI check waits for a pull request.

If a check or commit fails, stop and report the blocker. If an existing hook needs a later area's changes to pass, ask the maintainer to combine the dependent changes in one checked commit rather than bypassing the hook.

Done when each applied pin matches its target and each area and migration passes its checks, or a check cannot run here and is open (step 4).

## 4. Report

Report per area: changed, kept by the maintainer's answer, or already matching, and each check's result with supporting evidence. List deferred upgrades and migrations with the reason. Name each check that could not run as open, with what runs it later.

## Areas

### 1. mise

Target, in the repository's mise configuration (`mise.toml` or `.mise.toml`; a repository without one gets `mise.toml`):

- `[settings] minimum_release_age = "7d"`.
- `[tools]` pins `hk` and `gitleaks` to exact versions: what `mise latest <tool> --minimum-release-age 7d` prints, with a floor of 2.15.0 for `hk`. Keep newer pins even during cooldown. An exact version installs despite `minimum_release_age`. A gitleaks from another source, such as an npm package, moves to mise.
- The task that installs the Git hooks:

  ```toml
  [tasks.hooks]
  description = "Install git hooks (via hk, using mise)"
  run = "hk install --mise"
  ```

The project's other tools stay the repository's choice.

Check: `mise trust && mise install` succeeds (it also updates an existing `mise.lock`), and `mise exec -- hk --version` prints 2.15.0 or newer. Area 4 installs the hooks before its commit.

### 2. Package manager cooldown

Target: packages install only after 7 days, except `@mrclrchtr/devkit`, which Renovate proposes without a cooldown.

- pnpm, in `pnpm-workspace.yaml` (minutes): `minimumReleaseAge: 10080` and `'@mrclrchtr/devkit'` in `minimumReleaseAgeExclude`.
- Bun, in the `[install]` table of `bunfig.toml` (seconds): `minimumReleaseAge = 604800` and `"@mrclrchtr/devkit"` in `minimumReleaseAgeExcludes`.
- Another package manager: report that the standard has no setting for it.
- A repository that gets its first `package.json` in area 3: the setting of the package manager chosen in step 2.
- Without `package.json`: nothing to set; Renovate's cooldown covers the mise tools.

Keep the repository's other excludes. Check: area 3 installs the current devkit even when it is younger than 7 days.

### 3. `@mrclrchtr/devkit`

Target: a devDependency at the exact current version (`npm view @mrclrchtr/devkit@latest version`). Pass `@mrclrchtr/devkit@<target>` to `pnpm add -D --save-exact`, `bun add -d --exact`, or `npm install -D --save-exact`.

A repository that gets its first `package.json` here pins its runtime and package manager first, in `[tools]` of the mise configuration at what `mise latest <tool>` prints: `node` (26.15.0 or newer) and `pnpm` or `bun`; npm comes with `node`. Then it runs `mise install` and the install command through `mise exec --`. An existing repository keeps how it provides them. If it runs devkit on Node.js, verify that its version satisfies devkit's `engines.node` before installing.

A repository that stays without `package.json` (step 2): `[tools]` in the mise configuration pins `node` (an exact version 26.15.0 or newer) and `"npm:@mrclrchtr/devkit"` at the exact current version, followed by `mise install`; see `docs/reference/hook-baseline.md`, section "Without package.json".

`devkit.toml` holds only values that differ from the defaults; `docs/reference/configuration.md` lists the keys. Without such values there is no file. Commit the CLI upgrade before adding new tables or keys: older versions reject unknown settings. Verify support in the installed version's reference or its release notes, not just on `main`.

Check: `<pm> exec devkit --version` prints the pinned version. Use that installation's `--help` and command help for areas 4, 6 and 7: the reference on `main` can be newer. Use only commands and options it lists.

### 4. `hk.pkl` on the Hook Baseline

Target: a normal hk configuration that imports the Hook Baseline, the released Pkl package `devkit`. The baseline's steps and hooks are in `docs/reference/hook-baseline.md`. Take the highest `pkl-vX.Y.Z` tag by version sort; a repository without `package.json` needs 2.2.0 or newer, so stop and report when the highest is older:

```sh
git ls-remote --tags --refs https://github.com/mrclrchtr/devkit.git 'pkl-v*' | grep -Eo 'pkl-v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1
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
- **Suspected redundant overrides.** During the survey, compare the effective step with and without the override in a temporary Git repository outside the checkout. In a subshell, clear Git's local variables (`unset $(git rev-parse --local-env-vars)`) before initializing the fixture. Use the same representative tracked file, exact hk pin and proposed Hook Baseline in both cases. Keep other local settings identical and clean up on exit.

  For example, in the fixture's `hk.pkl`, bind `local s = devkit.steps["trailing-whitespace"]` and add a probe step to `steps`: `["check=\(s.check) diff=\(s.check_diff) fix=\(s.fix)"] = s`. Inside the fixture, run `mise exec hk@<pin> -- hk run pre-commit --all --plan --json` with the surveyed pin and select just the probe name. Repeat with the local amendment applied to `s`. The plan alone shows selection, not commands. Compare filters and conditions too. Keep overrides that differ or cannot be verified.
- **Replaced tools**: `docs/reference/hook-baseline.md` lists what the baseline replaces in an existing repository. Remove them only after the maintainer's yes in step 2, together with their configuration files and dependencies. gitleaks scans the staged content at commit time and, in the baseline's `pre-push` hook, the commits of a push; area 7 runs that hook in CI. A `pre-push` hook of the repository's own goes into the `(devkit.hooks(...))` amend.
- **gitleaks findings.** gitleaks has more rules than `detect-private-key`, so an existing repository has false positives: test fixtures, placeholders, IDs. During the survey, if there are tracked files, scan the index in a temporary directory outside the repository so ignored files stay out. Set `version` to the exact gitleaks version the repository will use (keep a newer pin). Run mise there with the explicit version so the scan needs no project pin or prior install:

  ```sh
  (
    tmp=$(mktemp -d) || exit 1
    trap 'rm -rf "$tmp"' EXIT
    git checkout-index -a --prefix="$tmp/index/" &&
      cd "$tmp" &&
      mise exec "gitleaks@${version:?set the surveyed version}" -- sh -c 'cd index && gitleaks dir . --no-banner --redact -v'
  )
  ```

  If the version is unknown or the scan cannot run, report the gap and defer the hook migration. A real secret is removed and rotated. Release each false positive in `.gitleaks.toml` with `[extend] useDefault = true`: an `[[allowlists]]` entry with `targetRules` set to the rules it reports, or a `gitleaks:allow` comment on the line. Scope `paths` to the file or directory of the finding, not to a parent that also holds the repository's own files. An entry with `paths` and no `targetRules` turns off every rule for those files, including the `private-key` rule that `detect-private-key` applied. The scan reads the index: stage `.gitleaks.toml` before scanning again. Findings in the history need no release, since the baseline scans only new commits.
- **Local check cache.** Survey each repository check for [hk result caching](https://hk.jdx.dev/configuration.html). Set `cache = true` for deterministic checks that can safely skip execution. For a check that reads only `{{files}}`, hk keys those files automatically. Otherwise set `cache_inputs` to repository-relative globs covering **all** inputs, including source, tests, fixtures, configuration, tool pins and lockfiles. These globs replace the file list and exclude ignored files. Keep independent checks separate. Leave checks uncached if they depend on untracked state such as a service, need to produce artifacts, or their inputs are uncertain. Report which steps reuse results and why the others run every time.
- **Index-only steps.** During the survey, trace each local step through the commands and scripts it calls. A step that reads only the index (`git diff --cached`, a `--staged` flag, `git.staged_files`) checks nothing, or fails, in `hk check --all` and in `devkit land`'s range run, where nothing is staged. Ask the maintainer in step 2 which way it goes:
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

Run hk through `mise exec --`. Before the area 4 commit:

1. `hk validate --deny-warnings` exits 0.
2. `hk run pre-commit --all --plan` lists the repository's own steps and the baseline's, and none of the removed ones.
3. With a change staged, `hk run pre-commit` passes.
4. No step in `steps` reads only the index, except the baseline's `gitleaks`: a passing run does not show a step that checked nothing.
5. `hk check --all` passes. For newly cached checks, repeat with `hk check --all -v` on unchanged inputs. Require exit 0 and a cache hit for each new step. Match the exact step name in hk's step field and `passed before, unchanged` on the same line, not `cache` in debug output. Emit only the step name and diagnostic.
6. `mise run hooks` installs the Git hooks including pre-push (look for active registrations with `git hook list <event>`, or executable hook files on older Git).
7. Use a temporary message file for both probes. Require a nonzero exit and the named diagnostic for each rejection: a repository hook can fail before commitlint runs.
   - **Baseline rule:** `<pm> exec devkit commit-msg <file>` rejects `ci!: test` with `breaking-type-enum`.
   - **Installed hook:** `git hook run commit-msg -- <file>` rejects `not a conventional commit` with commitlint's `type-empty` diagnostic and accepts `feat: test`.
   Delete the file even if a probe fails.
8. When available, `<pm> exec devkit doctor` exits 0. Report warnings separately; resolve an `lsof` warning before removing a worktree in area 6.

**After commit** (or immediately if area 4 needs no commit), run both range checks. If `HEAD` has no parent, retry after the next commit; report both as open if there is still no parent at the end of setup.

- `hk run pre-push --from-ref HEAD~1 --to-ref HEAD` runs the baseline's `gitleaks` step and passes.
- `hk run pre-commit --check --from-ref HEAD~1 --to-ref HEAD` passes.

### 5. Renovate

Target: `renovate.json` or `renovate.jsonc` in `.github/` extends `github>mrclrchtr/devkit`. Keep either file in place. Move a configuration from another location (such as a root `.renovaterc`) into `.github/` as `renovate.json`, or `renovate.jsonc` for comments.

During the survey, find tests and scripts that read the local configuration (for example, `rg --hidden -l -g '!.git' 'renovate\.json'` or `git grep --untracked -l 'renovate\.json'`; also search for the current filename if different). Keep each setting they read locally, even if the preset supplies it. For the rest, parse the local JSON or JSONC and <https://raw.githubusercontent.com/mrclrchtr/devkit/main/default.json>. Compare settings, custom managers and package rules by field, ignoring object key order but preserving array order. Report differences by entry and field. Check the effect of preset expansion and local overrides: multiple rules can match and later rules can override earlier ones. Remove an entry only if the preset replaces it without changing behavior.

Check: from the repository root, `npx --yes --package renovate -- renovate-config-validator --strict` passes. Without a filename the validator checks repository rather than global configuration.

### 6. Agent workflow

The standard setup configures Land to run the full shared checks. When `<pm> exec devkit land --help` names `land.check`, set `check = "mise exec -- hk check --all --quiet"` under `[land]` in `devkit.toml`. Older versions require the explicit check below.

Treat a different existing check as a replacement in step 2: preserve its checks in `hk.pkl` or keep the maintainer's chosen command. Keep a narrower Land check only if the repository separately reviewed and adopted it and the evidence still meets [ADR 0006](https://github.com/mrclrchtr/devkit/blob/main/docs/adr/0006-land-check-coverage.md). Otherwise propose restoring full coverage.

Optional features, only with approval in step 2 and verified support in the installed version:

- **Local capacity.** If competing local checks cause delays or failures, propose a Pitchfork reservation for the heavy phase only, outside CI. Follow `docs/reference/capacity.md` and verify the live budget with `<pm> exec devkit capacity status`. For existing reservations, check whether the runner knows its worker limit. If so, propose reporting it via `DEVKIT_CAPACITY_WORKERS` on the reservation command only. Verify the limit in `capacity stats` after a run; leave runner settings unchanged.
- **Land diagnostics.** For recurring check timeouts, offer hk JSONL to show active steps, noting that it replaces human-readable check logs. For Vitest projects, offer the optional Land reporter alongside existing reporters. Check the supported commands and versions in `docs/reference/land.md`.
- **Revert guard.** If updates to generated files have triggered false alarms, propose the narrowest repository-relative Git globs for `land.revert-exclude` (`docs/reference/land.md`). Show which tracked files match and explain that the guard also ignores real rollbacks and deletions of those files.

Keep project instructions short. Preserve equivalent guidance and the repository's push, release and approval rules. Add only missing triggers and project-specific steps. Link to shared procedures instead of copying examples, queries or recovery steps.

Target, in `AGENTS.md` or `CLAUDE.md`, whichever the repository has (`AGENTS.md` when it has neither):

- Open the workflow with a short overview: devkit manages Git worktrees, checks commits and repository setup, and lands changes on local `main`. For GitHub Actions projects, point to `github.md` in the reference below for CI timings, run inspection and failure diagnosis. Keep any project-specific workflow name or wrapper. Point agents to `<pm> exec devkit --help` for available commands and `<pm> exec devkit <command> --help` for options. Use the repository's actual invocation throughout.
- For configuration and workflow details, point agents to the bundled `node_modules/@mrclrchtr/devkit/docs/reference/`. For a mise-only install, tell them to find `docs/reference/` under `mise where npm:@mrclrchtr/devkit` instead.
- Work in a Numbered Worktree: `<pm> exec devkit worktree add`. In an existing one, run `git status --short --branch && git merge --ff-only --no-autostash --no-overwrite-ignore main && <pm> exec devkit status` as one command before reading code. Omit the last step if devkit is not installed. Wait for the command to finish before running other Git commands there. On failure, stop and report the error. Account for existing commits and local changes before starting work.
- Seek independent design review before implementing architecture decisions that are expensive to reverse.
- Before landing, assess the combined change from the edits and check results already in context. Fill gaps with a diff summary and selected hunks.
- Run the code-review skill against the merge base with local `main` on request or for substantial non-mechanical changes, architecture changes, complex interactions or costly failure modes. Include examples of risks specific to the repository when writing this rule. Let the skill select the review axes even without an originating issue.
- A clean rebase needs no second review. If the rebase conflicts, review the resolution before landing again.
- When available, use `<pm> exec devkit worktree list` to find checkouts and `<pm> exec devkit worktree setup` there to retry a failed install after fixing its cause. If the install failed before linking devkit, stay in the new worktree and run `worktree setup` with the absolute path to the original checkout's `node_modules/.bin/devkit`.
- Land with `<pm> exec devkit land`. Prefer `--compact` when supported. On failure, inspect the reported log and follow the repository's retry rules; otherwise stop and report the failure. When its help lists `--no-rebase`, use the default automatic rebase. Run checks that a rebase can invalidate inside Land. Pass `--no-rebase` only if a review or a check outside Land depends on the exact `main` commit. Add `--expect <n>` for multiple intended commits (on older versions, always). Without `land.check`, append `-- "mise exec -- hk check --all --quiet"`. Put further checks in the `check` hook of `hk.pkl` so CI runs them too (area 7).
- For a read-only preview, add `--dry-run` when supported. `--plan` can perform a real rebase.

For GitHub Issues, keep one pointer in the agent file to the project's issue tracker instructions (usually `docs/agents/issue-tracker.md`). Put missing guidance there, or directly in the agent file if there is no tracker document. Preserve local claim, target and closure rules, including exceptions for specific workflows.

- Before claiming, stop on an existing claim (such as the `claimed` label), open native blockers or unknown results.
- Use native dependencies across repositories. For multi-level planning, link to [Inspect a blocker chain](https://github.com/mrclrchtr/devkit/blob/main/docs/reference/github.md#inspect-a-blocker-chain).
- If `<pm> exec devkit github issues publish --help` lists `--schema`, point to [batch publishing and recovery](https://github.com/mrclrchtr/devkit/blob/main/docs/reference/github.md#devkit-github-issues-publish) for multiple approved sub-issues under one parent. Give the project's invocation, require a dry run and make this an exception to any `gh`-only rule.
- After landing, comment on the outcome and impact before closing each issue. Check which open issues it blocked; follow local approval rules before posting updates.

A worktree or landing script of the repository's own is replaced only after step 2 listed what it does beyond `devkit worktree add`, `devkit worktree remove`, and `devkit land`, and the maintainer agreed; commands it runs in a new or removed worktree map to `setup` and `teardown` in `devkit.toml` (`docs/reference/worktree.md`).

**On a devkit upgrade**, if the repository keeps a `devkit land` wrapper, run “Test a land wrapper” in `docs/reference/land.md` against the upgraded installation. Require a passing preview before landing and include its output in step 4.

**After commit** (or immediately if area 6 needs no commit), run `<pm> exec devkit worktree add --base HEAD` from the setup checkout. Verify that `<repository>-wtN` starts at the setup commit and has its dependencies installed, if any. If `--base` is unavailable, use plain `worktree add` when `HEAD` matches `main`; otherwise defer the check until landing.

Remove only the worktree this check created, from the main checkout with `<pm> exec devkit worktree remove <N>`. If `main` lacks the setup commit, leave cleanup open until it contains that commit. Report the path, number and remaining command; never use `--force` for this check.

### 7. CI

Target: one GitHub Actions job on every pull request and push to `main` runs the full shared checks even when Land runs a subset, as in `docs/reference/ci.md`: checkout with `fetch-depth: 0`, mise, the frozen install (none without `package.json`), then

- `mise exec -- <pm> exec devkit commits check --from "$FROM_SHA" --to "$TO_SHA"` (without `package.json`: `mise exec -- devkit commits check ...`), which runs the `commit-msg` hook on every message and the `pre-push` hook (the secret scan) over the range;
- `mise exec -- hk check --all` with `HK_CACHE: "0"` in that step's `env` so CI verifies the tree independently of local result caching.

When `<pm> exec devkit commits check --help` lists `--strict`, add it to the range check for pull requests and pushes with full history. See `docs/reference/commits.md` for missing history and new branches.

During the survey, first list each workflow's triggers and filters, then each job's ID and name, `needs`, job and step `if` conditions, check commands and `uses` references. Note runners, matrices, environments, containers and services by name. Open individual job bodies, called workflows, actions and scripts only to resolve gaps. Before proposing a removal, check which jobs need it, which workflows call it and which rulesets require its status.

Map each existing CI job:

- A shared check (lint, format, typecheck, fast tests, workflow lint) moves into the `check` hook or the top-level `steps` of `hk.pkl`, and its CI job or step goes; CI runs it through `hk check --all`.
- A commit-message check in CI (commitlint over a range, a shell loop over the commits) goes; `devkit commits check` replaces it.
- A secret scan of the repository's own goes once `devkit commits check` runs.
- A job that needs its own environment (an operating-system matrix, a database, end-to-end tests, a deployment, a release) stays.

Keep the repository's action pins, runners, and job names; a job name that a branch ruleset requires as a status check stays, or the ruleset changes with it.

Check: in a pull request, both steps run and pass, and the job log of `devkit commits check` shows `✓ The pre-push hook accepts`. Without an `origin` on GitHub, the workflow is still created and the check stays open (step 4).
