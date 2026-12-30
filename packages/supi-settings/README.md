<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-settings">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-settings/assets/social-preview.png" alt="SuPi Settings" width="100%">
  </a>
</div>

# @mrclrchtr/supi-settings — One Settings Screen for SuPi in Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-settings)](https://www.npmjs.com/package/@mrclrchtr/supi-settings)

Change the settings of all your SuPi packages in one searchable screen, `/supi-settings`, for the current project or for all projects, instead of editing JSON files. The `supi-setup` skill audits your SuPi installation and configuration and proposes fixes.

| | |
|---|---|
| For | You: the `/supi-settings` command and the `supi-setup` audit skill, which you start yourself. |
| Context cost | None in every request ([details](#context-cost)) |
| Needs | Other SuPi packages: they contribute the settings that the screen shows. The interactive terminal UI. |
| Status | Recommended release stack |

![Searching and switching scope in /supi-settings](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-settings.gif)

## Install

```bash
pi install npm:@mrclrchtr/supi-settings
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## Usage

### Change a setting

Run `/supi-settings`. The screen shows one page for each loaded SuPi package that has settings, for example **Web**, **Debug**, or **Skills**. It starts in project scope. The package has no settings of its own.

| Input | Action |
|---|---|
| Type text | Filter by page, setting, key, or displayed value |
| Up or Down | Move through the settings |
| Enter | Open the actions for the selected setting |
| Space | Cycle a boolean, enum, or fixed numeric choice |
| Tab | Switch between project and global scope |
| Escape | Close the current menu or the settings screen |

Free-text, list, model, and custom settings open an editor or a picker from Enter. A list takes comma-separated values.

### Project and global values

Each value shows where it comes from: `(project)`, `(global)`, or `(default)`. A project value overrides the global value, and a global value overrides the package default.

- In project scope, **Inherit from global** or **Use default** deletes the project value.
- In global scope, **Reset to default** deletes the global value.

The header shows the config file of the current scope. The global file is `<agent-dir>/supi/config.json`; see [global config file](../../README.md#global-config-file) for `<agent-dir>`, its default, and migration.

### Settings that need a reload

Most changes apply to the running session. A few settings are read only at startup, for example **Disabled Servers** of LSP or whether a skill loads. After you change one, the header shows `Reload pending: offered on close`, and when you close the screen, it asks once whether to reload Pi. If you set the value back before you close the screen, it does not ask. If you decline, run `/reload` later.

### Audit your SuPi setup

```text
/skill:supi-setup
```

The agent checks your installation and configuration for the current project and reports one verdict per check, with evidence:

- obsolete, duplicate, or missing SuPi package declarations
- missing or failed language servers, native TypeScript server resource use and, with your permission, a comparison of two resource profiles
- TypeScript code-action formatting that does not match the project's indentation
- large generated directories that Code Intelligence should exclude
- stale, retired, or orphaned config sections
- the Review bootstrap command and the Plan Critique skills, when those packages are installed
- installed Matt Pocock skills that have a SuPi variant in the [public catalog](https://github.com/mrclrchtr/supi/blob/main/.claude-plugin/marketplace.json). The audit suggests an install command for each match but does not replace skills.

It changes nothing until you confirm each proposed change. Pi does not select this skill by itself; start it with `/skill:supi-setup`.

## Context cost

The settings screen is terminal UI only; the model never sees it. The skill costs tokens only when you start it. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | None |
| When used | `/skill:supi-setup` adds ~3,250 tokens of instructions, plus the commands and tool results of the audit and its report. |

The screen helps you lower the cost of other packages: turn off their setting-gated tools there.

## Requirements, limits, and privacy

- The screen works only in Pi's interactive terminal UI, not in print, JSON, or RPC mode.
- If no loaded package contributes settings, `/supi-settings` shows `No settings registered by SuPi extensions`.
- Most packages store values in `<agent-dir>/supi/config.json` (global) and `<project>/.pi/supi/config.json` (project). A package can use its own store; for example, Skills changes Pi's resource settings. Each package validates and applies its own values.
- If one package fails to read or save its settings, the screen shows the error, and the settings of the other packages stay available.
- The screen itself sends no model or network requests.
- The `supi-setup` skill needs shell access for the agent to run `pi list` and read config files. The language-server check needs `code_health` from [`supi-code-intelligence`](../supi-code-intelligence/README.md); without it, the skill reports that check as not checked. The optional benchmark needs Node and a trusted native TypeScript installation on macOS (with `ps`) or Linux (with `/proc`). It starts two temporary servers in sequence per comparison.

## Troubleshooting

- **A package's page is missing.** Check that the package is installed and loaded, then run `/reload`. Some packages, such as Code Intelligence, do not bundle this screen; install `supi-settings` next to them.
- **A change does not take effect.** Accept the reload offer when you close the screen, or run `/reload`.

## For extension authors

Packages contribute pages through `registerSettings()` and the `SettingsModule` types from `@mrclrchtr/supi-core/settings`. This package exports UI helpers for those modules from `@mrclrchtr/supi-settings/api`:

- `openSettingsOverlay(pi, ctx)` opens the settings screen.
- `createInputSubmenu(currentValue, label, done)` creates a free-text editor.
- `createModelPickerSubmenu(currentValue, done, ctx?, options?)` creates a model picker from static choices and the models that match Pi's `enabledModels`; it includes `disabled` by default.

See [`src/api.ts`](src/api.ts) and [`src/ui/settings-submenus.ts`](src/ui/settings-submenus.ts) for the reference.
