# supi-skill-patches

Preserve the upstream workflow and intent. Limit patches to SuPi integration and compatibility. Prefer improving shared tooling over changing a mirrored workflow for efficiency. Add and review one patch at a time.

## Sources and outputs

- Keep one fragment per added or changed file in `patches/mattpocock-skills/files/skills/<group>/<name>/<file>.patch`. Use paths relative to the skill directory inside the diff, for example `a/SKILL.md` and `b/SKILL.md`. Maintain SuPi-owned skills directly in repository-root `skills/<name>/` with their own license, never as upstream patch fragments or inside generated groups.
- `upstream.json` records every upstream group and skill name. Its `includedGroups` map selects eligible stable groups; only skills with per-file patch fragments are mirrored to root `skills/`.
- Each selected root `skills/<group>/` directory is generated output for skills.sh and is replaced as one unit. Do not put unmanaged files in these directories. `skills:sync` also generates `.claude-plugin/marketplace.json` to group the public catalog into Matt Pocock, SuPi end-user, and SuPi developer skills for skills.sh. Add a new extension-developer skill to `developerSkillNames` in `src/skill-mirror.ts`; only `supi-skills` belongs in the installer's `supiSkills`. Project-local `.pi/skills/` entries link to selected skill directories. Run `pnpm skills:sync` after changing the pin or any fragment.

## Update sequence

Renovate's custom regex manager uses the `git-refs` datasource to update `commit` in `upstream.json`. The [sync workflow](../../.github/workflows/skills-sync.yml) regenerates the catalog on Renovate PRs. If a patch fails, the PR check stays red until you repair the fragment manually.

1. For a manual update, compare the current pin with the target SHA on upstream `main` via GitHub’s compare API. Review `filename` and `patch` together in `.files[]` for mirrored skills. Adapt affected fragments and set `commit` to the full SHA you reviewed. For a new skill, add its first fragment in an included group.
2. Run `pnpm skills:sync` with mise 2026.12.10 or later and GitHub access. If a patch fails, compare the affected file at the pinned SHA, fix its fragment, and rerun sync.
3. Run `pnpm skills:check`. Both commands generate a temporary mise configuration from the patched skill names and the pin, run `mise install` and `mise skills ls --json` with experimental features enabled only for those child processes, and fetch the inventory and license from GitHub at the same SHA.
4. Review added, removed, and changed skills. Update affected `.pi/skills/` links manually.
5. Follow the workspace-wide verification steps in [Choose checks](../../docs/conventions/testing.md#choose-checks).

Each generated skill must include a license. The mirror adds `LICENSE.mattpocock` when a skill has no license; keep a license file directly in each SuPi-owned skill directory.
