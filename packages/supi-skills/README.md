<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-skills">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-skills/assets/social-preview.png" alt="SuPi Skills" width="100%">
  </a>
</div>

# @mrclrchtr/supi-skills — Skill Controls and `$` Shortcuts for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-skills)](https://www.npmjs.com/package/@mrclrchtr/supi-skills)

Choose for each installed skill in the [Pi coding agent](https://github.com/earendil-works/pi), globally or per project, whether the model can select it, only you can start it, or it is off. Type `$` in the editor to search your skills and start one without its full `/skill:` command.

| | |
|---|---|
| For | You: a **Skills** section in `/supi-settings` and `$skill-name` shortcuts in the editor. |
| Context cost | None ([details](#context-cost)). Skills that you hide from the model leave the prompt. |
| Needs | [`supi-settings`](../supi-settings/README.md) for the **Skills** section. Optional: [`supi-extras`](../supi-extras/README.md) to hide skills for one session. |
| Status | Recommended release stack |

![The Skills section of /supi-settings offering Enabled, Model invocation disabled, and Disabled for one skill](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-skills.png)

## Install

```bash
pi install npm:@mrclrchtr/supi-settings
pi install npm:@mrclrchtr/supi-skills
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the packages for the current project only. The `$skill-name` shortcut works without `supi-settings`.

## Usage

### Choose what each skill can do

Run `/supi-settings` and open the searchable **Skills** section. Each skill has one of these states:

| State | Model | You (`/skill:name`, `$name`) |
|---|---|---|
| **Enabled** | Sees the skill in its skill catalog and can load it | Can start it |
| **Model invocation disabled** | Does not see the skill | Can start it |
| **Disabled** | Pi does not load the skill | Cannot start it |

Press `Tab` to switch between project and global scope. Each row shows where its value comes from: the skill itself, the global scope, or the project scope. A project choice overrides the global choice, and the global choice overrides the skill's own `disable-model-invocation` setting. Reset a row to inherit the broader value again.

- A change between **Enabled** and **Model invocation disabled** applies from the next request. SuPi does not change the skill's `SKILL.md`.
- A change to or from **Disabled** changes Pi's resource settings and needs `/reload`. `/supi-settings` offers the reload.
- Skills that another extension adds while Pi runs support only **Enabled** and **Model invocation disabled**. Pi has no persistent load setting for them.
- When two sources provide a skill with the same name, Pi shows only the active one. If you disable it, the other source can become active after `/reload`; the row then shows that source.

### Start a skill with `$`

Type `$` and part of a skill name in the editor. Autocomplete lists only skills; select one to insert `$skill-name`. When you submit, SuPi replaces it with `/skill:skill-name`, at the start of the prompt or after a space:

```text
$code-review Review the current changes.
```

Outside a `$...` word, Pi's normal command and file completion works as usual.

### Hide skills for one session

With [`supi-extras`](../supi-extras/README.md) installed, the **Skills** tab of `/supi-capabilities` lists the skills that the model can see. A skill that you hide there leaves the model's skill catalog for the current session only. Pi settings and SuPi skill settings do not change, and you can still start the skill with `/skill:name` or `$name`. Resume keeps the choice, and a fork copies it. Use **Reset Skills** to show all eligible skills again.

## Settings

The **Skills** section writes to two places:

| State | Stored in |
|---|---|
| **Enabled** / **Model invocation disabled** | SuPi config: `<agent-dir>/supi/config.json` (global; see [global config file](../../README.md#global-config-file)) or `.pi/supi/config.json` (project) |
| **Disabled** | Pi settings: `<agent-dir>/settings.json` (global) or `.pi/settings.json` (project) |

The SuPi config stores one record for each skill that you changed. The allowed values are `enabled` and `disabled`; a missing record inherits the broader value:

```json
{
  "skills": {
    "$schemaVersion": 2,
    "review": {
      "modelInvocation": "disabled"
    }
  }
}
```

Older versions stored boolean values in `skills.modelInvocation`. SuPi reads that format and migrates valid entries the next time it writes the settings.

## Context cost

The package adds no tools and no prompt text. It can only remove skills from Pi's skill catalog. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | None. Each skill that you set to **Model invocation disabled** or **Disabled** removes its name, description, and file path from the prompt, normally 50–200 tokens. |

To reduce the cost, set skills that you start only yourself to **Model invocation disabled**. If you set a skill to **Enabled** although its `SKILL.md` sets `disable-model-invocation: true`, that skill is added to the catalog.

## Requirements and limits

- Project choices need a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`. In an untrusted project, SuPi ignores the project's skill choices and refuses to write new ones.
- The `$` autocomplete needs Pi's interactive editor. The `$name` replacement also applies to prompts sent through RPC.
- `$name` works only for skill names that use lowercase letters, digits, and hyphens and that start with a letter or digit.
- SuPi reads the installed skill names when the session starts. Run `/reload` after you add or remove skills.

## Troubleshooting

- **`$name` stays as text.** The skill was added after the session started, or its name has other characters. Run `/reload`, or use `/skill:name`.
- **A warning says "Invalid skills config".** A record in the named config file has a value other than `enabled` or `disabled`. SuPi ignores the value and keeps it until you fix it or choose a state in `/supi-settings`.
- **A choice does not change the prompt and Pi prints "Could not apply skill model-invocation overrides".** Another extension replaced the system prompt in a way that SuPi cannot match. Disable the skill fully, or check the other extension.
- **Disabled is not available for a skill.** Another extension adds the skill while Pi runs; see [Choose what each skill can do](#choose-what-each-skill-can-do).

## Credit

The skill controls are inspired by [Whamp/pi-skill-toggle](https://github.com/Whamp/pi-skill-toggle). SuPi uses Pi's resource settings and the shared settings UI instead of the upstream custom overlay and theme configuration.
