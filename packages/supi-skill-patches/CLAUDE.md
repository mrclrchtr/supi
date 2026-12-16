# supi-skill-patches

## Sources and outputs

- `patches/mattpocock-skills/files/` is the source of truth for SuPi changes. Keep one patch fragment for each file added or changed in the patched dependency. Maintain SuPi-owned skills directly in repository-root `skills/<name>/` with their own license, never as upstream patch fragments or inside generated groups.
- `patches/mattpocock-skills/combined.patch` is generated for pnpm. Run `pnpm skills:patches:compose` after a fragment changes.
- `upstream.json` records every upstream group and skill name. Its `includedGroups` map selects eligible stable groups; only skills with per-file patch fragments are mirrored to root `skills/`.
- Each selected root `skills/<group>/` directory is generated output for skills.sh and is replaced as one unit. Do not put unmanaged files in these directories. `skills:sync` also generates `.claude-plugin/marketplace.json` to group the public catalog into Matt Pocock, SuPi end-user, and SuPi developer skills for skills.sh. Add a new extension-developer skill to `developerSkillNames` in `src/skill-mirror.ts`; only `supi-skills` belongs in the installer's `supiSkills`. Project-local `.pi/skills/` entries link to selected skill directories. Run `pnpm skills:sync` after the dependency changes.

## Update sequence

Renovate drives updates: its npm manager reads the SHA specifier in `package.json` as a digest of the upstream default branch and updates `pnpm-lock.yaml` with it, and `.github/workflows/skills-sync.yml` runs `skills:sync` on its PRs, filtered by the branch prefix `renovate/mattpocock-skills-`. Changing the specifier format or the dependency name breaks this chain; `scripts/__tests__/skills-sync-workflow.test.mjs` covers it. The review rule in `.github/renovate.json` matches by `matchDepNames`, because the npm manager's `packageName` is `mattpocock/skills`. Add no custom manager for the specifier: it opens a second PR without the lockfile, inside the automerged routine group. `permissions` in `pnpm-workspace.yaml` approves the skills by repository (`mattpocock-skills@git+https://github.com/mattpocock/skills.git`), so a new commit needs no new approval; an exact-commit key would make `pnpm install` unlink the skills and delete the tracked `.gitignore` files in the agent skill directories after each update. Follow the steps below for a manual update or to repair a Renovate PR.

1. Update the `mattpocock-skills` commit SHA in `package.json`. The dependency tracks upstream `main`, pinned to a full commit SHA; Renovate proposes new `main` commits as digest updates.
2. Run `pnpm install`. If a patch no longer applies, fix the affected fragments and run `pnpm_config_verify_deps_before_run=false pnpm skills:patches:compose` to skip automatic installation while rebuilding the patch. Then rerun `pnpm install` normally.
3. Use `pnpm skills:patches:split` only to import a complete refreshed combined patch: it deletes and rebuilds the fragment tree.
4. Run `pnpm skills:sync`, review added, removed, and changed skills, and update affected `.pi/skills/` links manually.
5. Follow the workspace-wide verification steps in [Commands](../../CLAUDE.md#commands).

For a newly patched upstream skill, add its patch fragment, then run `pnpm skills:patches:compose`, `pnpm install`, and `pnpm skills:sync`.

Add and review patches one at a time only when they are necessary. Keep changes narrow. Each generated skill must include a license. The mirror adds `LICENSE.mattpocock` when a skill has no license; keep a license file directly in each SuPi-owned skill directory.
