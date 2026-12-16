<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-skill-patches">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-skill-patches/assets/social-preview.png" alt="SuPi Skill Patches" width="100%">
  </a>
</div>

# supi-skill-patches — Maintenance workspace for the SuPi skills catalog

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers)

Keeps the root [`skills/`](../../skills) catalog current: it patches selected [mattpocock/skills](https://github.com/mattpocock/skills) skills so they work with SuPi, mirrors them next to the SuPi-maintained skills, and checks the generated files for drift.

| | |
|---|---|
| For | SuPi maintainers, through `pnpm skills:*` scripts. Users do not install this package. |
| Context cost | None by itself. Each skill that a user installs adds its name and description to the prompt. |
| Needs | The workspace dependencies (`pnpm install`) |
| Status | Private workspace package. Not a Pi extension, not published to npm, and outside the shared release version. |

Users install the committed catalog skills through [skills.sh](https://skills.sh), not through this package:

```bash
npx skills add mrclrchtr/supi -a pi --skill code-review commit
```

Skills installed through skills.sh are static Pi resources, so `@mrclrchtr/supi-skills` can enable them, hide them from model invocation, or disable them fully.

This checkout links selected catalog skills into `.pi/skills/`, so local agents use the generated files directly without a skills.sh install. `pnpm skills:sync` also generates `.claude-plugin/marketplace.json`, which groups the public catalog for the skills.sh installer into Matt Pocock skills (`mattpocock-skills`), SuPi skills (`supi-skills`), and SuPi developer skills (`supi-dev-skills`).

## Maintenance

`upstream.json` records every upstream skill group and uses `includedGroups` to mark the stable groups mirrored to the root catalog. Only skills with per-file patch fragments are mirrored; unpatched upstream skills are excluded. Each mirrored skill keeps its upstream `skills/<group>/<name>/` path. Sync replaces each selected group directory as one generated unit, so these directories cannot contain unmanaged files. The `mattpocock-skills` development dependency pins the upstream release.

One patch fragment exists for each changed upstream file under `patches/mattpocock-skills/files/`. pnpm consumes the generated `patches/mattpocock-skills/combined.patch`. The `grilling` patch uses `ask_user` from `@mrclrchtr/supi-ask-user` for each question round.

SuPi-maintained skills live directly in `skills/<name>/` (currently `commit`, `claude-md-improver`, `claude-md-revision`, and `pi-tui-design`), with their own license. Sync publishes developer skills (`developerSkillNames` in `src/skill-mirror.ts`, currently `pi-tui-design`) in the `supi-dev-skills` marketplace group; all other SuPi-maintained skills go to `supi-skills`, which the installer lists for end users. The two `claude-md-*` skills share identical `references/` files; `__tests__/unit/claude-md-references.test.ts` keeps them in sync. They are maintained in place, not patched into the upstream dependency, and sync preserves them. Upstream cross-skill references are retained; referenced unpatched skills are not bundled in this catalog.

```bash
pnpm skills:patches:compose # rebuild the pnpm patch from fragments
pnpm install                # apply the patch to the pinned dependency
pnpm skills:sync            # refresh root skills, upstream.json, and the skills.sh grouping manifest
pnpm skills:check           # check patch and generated-skill drift
```

A dependency update fails when a patch no longer applies. The maintenance test also reports upstream skill additions and removals.

Add and review one patch fragment for one upstream file. Do not add speculative patches.

## Automatic updates

[The skill sync workflow](../../.github/workflows/skills-sync.yml) runs for same-repository PRs opened by `renovate[bot]` on `renovate/mattpocock-skills-*` branches. It runs only when the PR changes files under `packages/supi-skill-patches/`. Upstream version updates change the dependency pin in this package's `package.json`, so they trigger the workflow. Changes only to `pnpm-lock.yaml` or `pnpm-workspace.yaml` do not trigger it.

1. A read-only job installs dependencies with the frozen lockfile, then runs `skills:sync` and `skills:check`.
2. A separate job checks the generated patch. It accepts only regular files in `skills/`, `packages/supi-skill-patches/upstream.json`, `.claude-plugin/marketplace.json`, and the pnpm-managed `.gitignore` files in `.agents/skills/`, `.claude/skills/`, and `.pi/skills/`. It rejects deletions of those `.gitignore` files. It does not install dependencies or run repository scripts.
3. The job pushes only if the PR is still open and its head is unchanged. It does not force-push. Unchanged output creates no commit.

The write job uses the existing `MRCLRCHTR_BOT_CLIENT_ID` variable and `MRCLRCHTR_BOT_PRIVATE_KEY` secret. The app needs repository contents write permission and pull request read permission. Its token lets the generated commit start normal PR checks. Renovate ignores the generated commit's author, so it can still update and rebase the PR.

Patch conflicts stop the workflow before generation. Fix the affected fragments and rebuild the combined patch; the workflow does not resolve conflicts or discard patches. Skill updates still require manual review. Check added and removed skills, and update affected `.pi/skills/` links by hand.

## Credit

The generated upstream skills are adapted from [mattpocock/skills](https://github.com/mattpocock/skills), licensed under MIT, and retain that license. SuPi-maintained catalog skills include their own license. `pi-tui-design` is based on work by Joel Hooks and keeps his MIT license (`skills/pi-tui-design/LICENSE.joelhooks`).
