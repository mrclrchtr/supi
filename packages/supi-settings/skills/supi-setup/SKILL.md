---
name: supi-setup
description: Audit SuPi packages and configuration for the current project and propose fixes.
disable-model-invocation: true
---

# SuPi setup audit

Audit how SuPi is installed and configured for the current project, then propose fixes. **Report first; change nothing until the user confirms each change.**

Every finding carries its **evidence**: the file, command output, or tool result that shows it. A suspicion without evidence goes under "Not checked" instead of becoming a finding.

## Sources of truth

| What | Where |
| --- | --- |
| Global SuPi config | `<agent-dir>/supi/config.json` |
| Project SuPi config (overrides global per key) | `.pi/supi/config.json` |
| Package declarations | `pi list` (project and user scope) |
| Server health and TypeScript backend | `code_health({ include: ["servers"] })` |
| Setting semantics | Each package's README (installed package directory, or `https://github.com/mrclrchtr/supi/tree/main/packages/<package>#readme`) |

Resolve `<agent-dir>` with `echo "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"`: `PI_CODING_AGENT_DIR` selects the agent directory (also when Pi starts with `--agent-dir`), and the default is `~/.pi/agent`. Use this directory for every global path in this skill.

Read `<agent-dir>/supi/config.json` and `.pi/supi/config.json` before any check. A missing file is normal; invalid JSON is a finding.

Project `code-intelligence` and `lsp` sections, and project tool prompt-surface overrides (e.g. in `ask-user`), apply only when Pi trusts the project. Prompt-surface overrides also need a trust-gated project resource such as `.pi/settings.json`. When such project settings exist but cannot apply, report it as a finding.

## Checks

Run every check. Each ends with a verdict: **ok**, **finding**, or **not checked** (with the reason, e.g. package not installed, tool unavailable).

### 1. Package declarations

Run `pi list`.

- **Obsolete direct declarations**: `@mrclrchtr/supi-agents`, `@mrclrchtr/supi-rtk`, `@mrclrchtr/supi-lsp`, `@mrclrchtr/supi-tree-sitter`, `@mrclrchtr/supi-bash-timeout` (now in `supi-extras`), `@mrclrchtr/supi-cache` (now in `supi-debug`), `@mrclrchtr/supi-antigravity` (now `supi-consulting`), `@mrclrchtr/supi-claude-md` (skills now via `npx skills add mrclrchtr/supi -a pi --skill claude-md-improver claude-md-revision`). LSP and Tree-sitter are still bundled by Code Intelligence; only their direct declarations are obsolete. Propose `pi remove npm:<name>` (add `--local` for project scope).
- **Legacy root package** `@mrclrchtr/supi`, or Git/local SuPi checkouts outside SuPi development: conflicts that block the installer for that scope. Propose removal with `pi remove <source>`.
- **The same package in both scopes**: the project entry replaces the personal one (with `autoload: false` it filters the personal package instead). Report it; propose keeping one only if the user did not intend the override.
- **Prompt Improver without Ask User**: `supi-prompt-improver` no longer provides the `ask_user` tool. When it is declared and `supi-ask-user` is not, report that `ask_user` is unavailable; propose `pi install npm:@mrclrchtr/supi-ask-user` (add `--local` for project scope) only if the user wants the tool.
- **Missing recommended packages**: propose `npx @mrclrchtr/supi-installer@latest` and pressing `r` for the Recommended column. The installer is interactive; the user runs it.
- **Suggestions from project signals**, only with evidence, for example `supi-review` for a Git repository with active branches, or the `claude-md-improver`/`claude-md-revision` skills (`npx skills add mrclrchtr/supi -a pi --skill claude-md-improver claude-md-revision`) when `CLAUDE.md` or `AGENTS.md` exists.

### 2. Language servers

Call `code_health({ include: ["servers"] })`. Compare it with the languages the project actually contains (manifests and file extensions).

- A detected language whose server is missing or failed is a finding. Name the server command from the `supi-lsp` README route matrix. SuPi never installs servers; it also finds built-in commands in the project's `node_modules/.bin`.
- SQL runs the Postgres Language Server only where `postgres-language-server.jsonc` exists. For PostgreSQL `.sql` files without it, propose `@postgres-language-server/cli` as a dev dependency and `postgres-language-server init`. Database connections set through `env` reach only the first session's shared daemon; propose `lsp.servers.sql.settings.db` instead (`supi-lsp` README).
- TypeScript: report the active backend (`native` or `tsserver`) and compiler version. A selection failure or configuration conflict is a finding.
- **Native TypeScript only:** compare the effective `lsp.servers.typescript.env` values of `GOMAXPROCS`, `GOGC` and `GOMEMLIMIT` with available CPUs and memory. Where observable, sample native LSP process RSS and group by working directory and parent. Distinguish other worktrees, editors and probe processes; do not dump process arguments or environments. Record unavailable evidence as **not checked**. Defaults and multiple servers alone are not findings.
- If the user reports pressure, measurements show contention, or a CPU override exceeds available CPUs, offer the [optional benchmark](benchmark.md) in the language-server row. Run it only with explicit consent. Treat tuning as a separate proposal requiring confirmation, not a prerequisite for setup.
- Servers running for languages the project does not use are fine; do not propose disabling them unless they fail.

### 3. TypeScript code-action formatting

TypeScript servers format organize-imports and unused-import edits with their own defaults (4-space indentation) unless `lsp.servers.typescript.settings` says otherwise. SuPi does not infer formatting from project files.

1. Determine the project's indentation from the formatter config in effect: `biome.json`/`biome.jsonc` (`formatter.indentStyle`, `formatter.indentWidth`), Prettier config (`tabWidth`, `useTabs`), or `.editorconfig` (`indent_style`, `indent_size`). Note which source you used. With no source, report "not checked".
2. Compare with `lsp.servers.typescript.settings.typescript.format` and `.javascript.format` (`indentSize`, `tabSize`, `convertTabsToSpaces`).
3. A mismatch, or no settings while the project indentation is not 4 spaces, is a finding. Propose the settings in project scope:

```json
{
  "lsp": {
    "servers": {
      "typescript": {
        "settings": {
          "typescript": { "format": { "indentSize": 2, "tabSize": 2, "convertTabsToSpaces": true } },
          "javascript": { "format": { "indentSize": 2, "tabSize": 2, "convertTabsToSpaces": true } }
        }
      }
    }
  }
}
```

Skip this check when the project has no TypeScript or JavaScript.

### 4. Code Intelligence exclusions

Automatic LSP work already skips `.git`, `.cache`, `.pi`, `.pnpm`, `node_modules`, `dist`, `build`, `out`, `coverage`, `.next`, `.nuxt`, `.turbo`, `__pycache__`, and `.gitignore` matches.

- Look for large **generated or vendored** directories that are none of these: tracked or non-ignored (`git ls-files`, `git status --porcelain --ignored=no`), e.g. `generated/`, `vendor/`, `third_party/`, snapshot or fixture dumps. Count files to show the size.
- A large generated directory not covered is a finding. Propose a `code-intelligence.exclude` pattern (gitignore syntax). Remember that a project list **replaces** the global list.
- Test fixtures with their own manifests appear as projects in the Workspace Overview and start language servers. Propose excluding the fixture root.
- Hand-written production source is never an exclusion candidate, even when large.

### 5. Stale or orphaned config

- `lsp.exclude` is a migration error: propose moving it to `code-intelligence.exclude`.
- An `lsp.servers.sql` override naming `sql-language-server` needs `args`, `rootMarkers: []`, and `requireRootMarker: false` (`supi-lsp` README); otherwise propose removing it.
- An `antigravity` section is ignored config from the retired `supi-antigravity` package. Propose removing it; if it disabled the tool, propose `consulting.agentToolEnabled: false` instead.
- `consulting.additionalReadOnlyDirectories` is ignored. Its replacement `consulting.additionalDirectories` lets the Consulting agent change those directories, not only read them. Report the old key and propose removing it; propose moving a directory to `additionalDirectories` only after the user confirms that the agent may change it.
- When `supi-debug` is declared, a prompt template `supi-tooling-retro.md` in `.pi/prompts/` or `<agent-dir>/prompts/` no longer applies, because the `/supi-tooling-retro` extension command takes precedence. Propose renaming it, e.g. to `my-tooling-retro.md`.
- A top-level section whose owning package is not declared (check 1) is dead config. Report it; propose removal only if the user confirms the package is gone for good.

| Section | Owning package |
| --- | --- |
| `agent` | `supi-agent` |
| `ask-user` | `supi-ask-user` |
| `bash-timeout` | `supi-extras` |
| `block-menu` | `supi-extras` |
| `cache` | `supi-debug` |
| `code-intelligence`, `lsp` | `supi-code-intelligence` |
| `codemode-view` | `supi-codemode` |
| `consulting` | `supi-consulting` |
| `context` | `supi-context` |
| `debug` | `supi-debug` |
| `footer` | `supi-extras` |
| `input` | `supi-extras` |
| `insights` | `supi-insights` |
| `plan-critique` | `supi-agent` |
| `promptImprover` | `supi-prompt-improver` |
| `promptSuggestions` | `supi-prompt-suggestions` |
| `review` | `supi-review` |
| `sessionCapabilities` | `supi-extras` |
| `skills` | `supi-skills` |
| `web` | `supi-web` |

An unknown top-level section is a finding with the verdict "unknown; verify against the package READMEs".

### 6. Review bootstrap

Only when `supi-review` is declared. `review.bootstrapCommand` runs once in each frozen Review Workspace.

- A JavaScript project with a lockfile and no bootstrap command: propose the matching install command (`pnpm install --frozen-lockfile`, `npm ci`, `yarn install --immutable`, `bun install --frozen-lockfile`).
- A bootstrap command for a different package manager than the lockfile is a finding.
- Other ecosystems: suggest a command only when the project documents one.

### 7. Plan Critique skills

Only when `supi-agent` is declared and `plan-critique.skills` is set in either config file. `/supi-plan-critique` refuses to start when a named skill is not loaded in the session or its `SKILL.md` sets `disable-model-invocation: true`.

- Locate each name's `SKILL.md` in the skill directories Pi loads (`.pi/skills/`, `.agents/skills/`, `<agent-dir>/skills/`, `~/.agents/skills/`) or in declared packages, and read its frontmatter.
- A `SKILL.md` that sets `disable-model-invocation: true` is a finding, even when a `skills.<name>.modelInvocation` override enables it: the Plan Critic reads the file itself. Propose removing the name.
- A name you cannot locate is "not checked": extensions can register skills elsewhere. Tell the user that `/supi-plan-critique` names every skill it cannot find.

### 8. SuPi variants of installed skills

Check project and global installs separately. Use `skills list --json` and `skills list -g --json` if installed, otherwise check `skills-lock.json` and `~/.agents/.skill-lock.json` against the Pi skill directories in check 7. Require an installed `SKILL.md` and a matching source of `mattpocock/skills` in that scope. Skip missing installs and aliases. Never infer origin from a name alone.

For candidates, read the [published catalog](https://raw.githubusercontent.com/mrclrchtr/supi/main/.claude-plugin/marketplace.json). Match exact skill names against the directory names in the `mattpocock-skills` plugin only. Report unavailable provenance or catalog data as "not checked".

For each match, offer an optional switch: `npx skills add mrclrchtr/supi -a pi --skill <name>` (add `-g` only for global installs). Show the existing path and source. Warn that replacing a shared skill can affect other agents and overwrite local edits.

## Report

Present one table, one row per check:

| Check | Verdict | Evidence | Proposed change |
| --- | --- | --- | --- |

Then list the proposed changes as exact JSON patches for the target config file, or exact commands. Default to **project scope**; propose global scope only for settings that are personal rather than project facts (e.g. models).

## Apply

Ask the user which proposed changes to apply. For each confirmed change:

- Config: edit the scoped `config.json` with a minimal edit that preserves every other key. `/supi-settings` is an alternative for settings it exposes.
- Packages: run `pi remove …` yourself when confirmed. Leave the interactive installer to the user.
- Skills: leave the install command to the user. Never remove or overwrite an existing skill.

Finish by telling the user to run `/reload` or restart Pi, and list any checks reported as "not checked".
