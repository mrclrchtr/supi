---
name: release
description: "Prepare, curate, and ship a SuPi release from main."
disable-model-invocation: true
compatibility: Requires Git, pnpm, and an authenticated gh CLI.
metadata:
  internal: true
---

# Release

A **Release Commit** is `chore: release X.Y.Z` on `main`. Pushing it is the release: CI verifies it, tags it, creates the GitHub release from the first `CHANGELOG.md` section, and publishes to npm. Rules and recovery live in `docs/conventions/release-preparation.md`; read it when a step fails.

You are the editor. git-cliff writes a commit list; you turn it into notes a SuPi user wants to read.

## 1. Prepare

1. Work in the worktree that has `main` checked out (`git worktree list`). `git pull --ff-only`. Stop and report if the tree is dirty.
2. Check that CI passed for the tip: `pnpm exec devkit github run watch` (bash `timeout` 2100) waits for the newest `ci.yml` run of `HEAD` and prints `<conclusion> <url>`. Stop and report a failed run; fix main before releasing.
3. Run `pnpm release:prepare`, adding `--version X.Y.Z` only when the user named a version. Keep its stdout: the root draft, per-package drafts, and commit range are your editorial input.
4. On error, report it verbatim and stop.

Done when `package.json` carries the new version and `CHANGELOG.md` starts with its section.

## 2. Curate the root notes

Rewrite the body of the first `CHANGELOG.md` section with `edit`, replacing the draft text up to the next `## [` heading; older sections stay byte-identical. Keep its `## [X.Y.Z](compare-link) (date)` heading line exactly. When the output says **Re-prepared**, keep curated notes and work in the newly listed commits; a section that is still a raw draft (bullets ending in commit-hash links) gets curated in full from `git log vPREVIOUS..HEAD`.

- Open with one sentence naming the release's themes.
- Group bullets under `###` headings by user-facing area (for example *Code Intelligence & LSP*, *Agents & Review*, *Web*), largest area first.
- Each bullet states the user-visible effect, not the implementation. Merge commits that deliver one change into one bullet.
- Put `### ⚠ BREAKING CHANGES` first when present, each with the required migration step. A breaking footer bumps the version to a major one even when it affects only repository process, such as CI job names. When no breaking entry changes a published API, command, config, or extension behavior, ask the user whether to re-prepare as a minor release with `--version`, and drop that entry from the notes.
- Keep issue links (`[#576](https://github.com/mrclrchtr/supi/issues/576)`); drop commit hashes.
- Collapse routine runtime dependency updates into one bullet; name Pi upgrades explicitly. Development tooling updates (devkit, hooks, mise, hk) are internal.
- Read a commit with `git show --stat <sha>` whenever its subject leaves the user impact unclear.

Done when every commit in `git log --oneline vPREVIOUS..HEAD` is covered by a bullet or deliberately dropped as internal. The draft omits `refactor` and `docs` commits, and one of them can reverse or extend a drafted change.

## 3. Curate package changelogs

Follow `docs/conventions/package-changelogs.md`.

1. For each package in **Package drafts**, make sure its `## [X.Y.Z]` entry in `packages/<pkg>/CHANGELOG.md` covers every user-visible change, adding bullets where missing. A library draft names the Extension Packages that bundle it; put its visible effects into their entries. Dependency bumps without visible behavior change stay out.
2. Rename each heading under **Untagged package headings** to `## [X.Y.Z]`, merging with an existing X.Y.Z entry.
3. Skip unchanged packages entirely.

Done when every package draft is either reflected in its changelog or judged internal, and no package changelog has an untagged heading other than X.Y.Z.

## 4. Review with the user

Show the user:

- the version and commit range;
- the curated root section in full;
- one line per touched package changelog, summarizing what its X.Y.Z entry says;
- `git diff --stat`;
- any public package that `node scripts/release-registry.mjs` reports as not on npm: CI cannot publish it, so tell the user it needs the bootstrap in *New packages* of `docs/conventions/release-preparation.md` after the push.

Ask for approval. Apply requested edits and show the result again. Pushing publishes to npm, so wait for an explicit yes.

## 5. Commit, validate, push

1. `git add -A && git commit -m "chore: release X.Y.Z"` with hooks enabled. A re-prepare can leave nothing to commit; then add `--allow-empty`, because CI releases only from a new Release Commit at the tip of main.
2. Run the CI release gate locally; `--before-push` also fetches `origin/main` and requires it to be the Release Commit's parent:
   `release_sha=$(git rev-parse HEAD) && RELEASE_SHA="$release_sha" RELEASE_VERSION=X.Y.Z node scripts/release-validation.mjs --before-push && echo "$release_sha"`.
   On failure, fix it with `git commit --amend --no-edit` and rerun. When `origin/main` advanced, follow its message; the recovery table has the same row.
3. `git push origin main`. Record the validated SHA from step 2 as `<release-sha>`. If main only accepts PRs, open one and rebase-merge it. Use the merged SHA instead: `gh pr view <number> --json mergeCommit --jq '.mergeCommit.oid'`, then `git fetch origin main`. The tip subject must remain exactly `chore: release X.Y.Z`; a `(#N)` suffix fails CI planning.

## 6. Watch CI

1. Watch the push with `pnpm exec devkit github run watch --commit <release-sha>` (bash `timeout` 2100). For a manual `workflow_dispatch` retry, use `pnpm exec devkit github run watch <run-id>` with the dispatched run's ID instead: its branch tip may differ from `<release-sha>`. The watch prints `<conclusion> <url>`; the run ID is the last segment of the URL.
2. Act on its exit code:
   - **0**: the run is green; continue with step 3.
   - **1** with a conclusion line: the run failed, and the failure excerpts follow; continue with step 4 or 5. **1** with a `✗` line is an error of the watch itself; report it.
   - **2**: the run was still going at the 30-minute deadline; watch it again with `pnpm exec devkit github run watch <run-id>`.
3. Success:
   - Fetch the tag for local `git-cliff` and check it against the recorded SHA, not a possibly newer `HEAD`: `git fetch --no-tags origin refs/tags/vX.Y.Z:refs/tags/vX.Y.Z && test "$(git rev-parse --verify 'refs/tags/vX.Y.Z^{commit}')" = '<release-sha>'`. On fetch failure or mismatch, stop and report; never force, move, or delete a tag.
   - `node scripts/release-registry.mjs --wait X.Y.Z` (bash `timeout` 1000) waits until every public package's `dist-tags.latest` is X.Y.Z; the last published packages can take several minutes to appear. On timeout, report the pending tags and version visibility. If CI published successfully and no newer release superseded this one, repeat the wait once. If still pending, report incomplete verification and stop. Only after all tags match, report the release URL (`gh release view vX.Y.Z --json url`).
4. Bootstrap block: follow [New packages](../../../docs/conventions/release-preparation.md#new-packages). Give the maintainer the exact artifact download and publish commands from the blocked run, or the commands printed by `--bootstrap` for local tarballs. Wait for confirmation that publication and trusted publisher setup are complete, then dispatch `publish_tag` and watch that run from step 1.
5. Other failure: classify the failure as code or transient from the excerpts the watch printed; when they leave the cause unclear, `node scripts/ci-failed-log.mjs <run-id>` (`--attempt N` for an earlier attempt) adds the runner load and the local commits since the run's commit. Propose the matching recovery from the recovery table in `docs/conventions/release-preparation.md`. A code fix is a new ordinary commit followed by this skill again; the same version is re-prepared.
