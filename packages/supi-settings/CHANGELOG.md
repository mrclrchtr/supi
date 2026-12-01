# Changelog

## [17.0.0]

- The `supi-setup` skill maps the `plan-critique` config section to `supi-agent` and checks the skills named in `plan-critique.skills`: a skill whose `SKILL.md` sets `disable-model-invocation: true` is reported, because `/supi-plan-critique` refuses it.

## [13.0.0]

- The `supi-setup` skill flags `@mrclrchtr/supi-bash-timeout`, `@mrclrchtr/supi-cache`, and `@mrclrchtr/supi-claude-md` as obsolete declarations, names their replacements (`supi-extras`, `supi-debug`, and `npx skills add mrclrchtr/supi`), and maps the `bash-timeout` and `cache` config sections to their new owners.

## [11.3.0]

- Added the user-invoked `supi-setup` skill, which audits SuPi packages and configuration for the current project and proposes evidence-backed fixes.
- Added package-specific release notes for project and global SuPi settings.
