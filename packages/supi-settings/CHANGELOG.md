# Changelog

## [23.1.0]

- `supi-setup` suggests optional SuPi variants of installed Matt Pocock skills without replacing them.

- The `supi-setup` skill checks native TypeScript server resource use and offers an optional project-specific benchmark on macOS and Linux.

## [23.0.0]

- Settings can group dynamic rows and name their reset actions. Opening a model picker with an unavailable model keeps it selected instead of suggesting a replacement.

## [21.0.0]

- **Breaking:** The global SuPi config edited in `/supi-settings` and audited by the `supi-setup` skill now lives in Pi's agent directory, and `/supi-settings` shows that path. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [20.3.0]

- The `supi-setup` skill now identifies `supi-extras` as the package that provides the `input` settings.

## [20.0.0]

- The `supi-setup` skill checks the new SQL route: it proposes the Postgres Language Server for PostgreSQL projects and reports an `lsp.servers.sql` override that still names `sql-language-server` without its arguments ([#780](https://github.com/mrclrchtr/supi/issues/780)).
- `/supi-settings` marks a project value that does not apply because the project is not trusted, for example `curl x | sh (project, ignored: not trusted)` ([#753](https://github.com/mrclrchtr/supi/issues/753)).

## [18.0.0]

- The `supi-setup` skill proposes excluding test fixtures that declare their own projects, which otherwise appear in the Workspace Overview and start language servers.
- When you change a setting that applies only after `/reload`, closing `/supi-settings` now asks once whether to reload Pi; while the screen is open it shows `Reload pending`. Setting the value back before closing withdraws the offer. The fixed "Reload or restart Pi after saving" line is gone, because most settings apply in the running session.

## [17.0.0]

- The `supi-setup` skill maps the `plan-critique` config section to `supi-agent` and checks the skills named in `plan-critique.skills`: a skill whose `SKILL.md` sets `disable-model-invocation: true` is reported, because `/supi-plan-critique` refuses it.
- The `supi-setup` skill also checks for the retired `supi-antigravity` package and its config section, the old `consulting.additionalReadOnlyDirectories` key, a shadowed `supi-tooling-retro` prompt template, Prompt Improver installed without Ask User, project settings that need Pi project trust, and the `block-menu`, `codemode-view`, and footer sections of `supi-extras`.

## [13.0.0]

- The `supi-setup` skill flags `@mrclrchtr/supi-bash-timeout`, `@mrclrchtr/supi-cache`, and `@mrclrchtr/supi-claude-md` as obsolete declarations, names their replacements (`supi-extras`, `supi-debug`, and `npx skills add mrclrchtr/supi`), and maps the `bash-timeout` and `cache` config sections to their new owners.

## [11.3.0]

- Added the user-invoked `supi-setup` skill, which audits SuPi packages and configuration for the current project and proposes evidence-backed fixes.
- Added package-specific release notes for project and global SuPi settings.
