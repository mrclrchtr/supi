<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-installer">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-installer/assets/social-preview.png" alt="SuPi Installer" width="100%">
  </a>
</div>

# @mrclrchtr/supi-installer — Choose SuPi Packages for Pi

Run one `npx` command to choose which SuPi packages Pi installs for a project and for all your projects. You select them in a terminal checklist, review the exact changes, and confirm; the installer then runs `pi install` and `pi remove` for you.

| | |
|---|---|
| For | You: a terminal command. It is not a Pi extension, so the agent does not see it. |
| Context cost | None. The installer runs outside Pi and sends no model requests. The packages you install have their own cost; see the [package catalog](../../README.md#package-catalog). |
| Needs | Node.js 22.19 or later, `pi` on `PATH`, and a saved Pi `/trust` approval for the project |
| Status | The main way to install, change, and remove SuPi packages |

## Start

1. Install [Pi](https://pi.dev) and Node.js 22.19 or later. Make sure `pi` is on `PATH`.
2. Open Pi in the target project directory. Use `/trust` to save approval for that directory or an ancestor.
3. Run the installer in a terminal:

```sh
npx @mrclrchtr/supi-installer@latest
```

To select another exact project directory:

```sh
npx @mrclrchtr/supi-installer@latest --project /path/to/project
```

The installer does not find a Git root, install Pi, or grant project trust. Without saved project approval, it exits even for global-only changes. `PI_CODING_AGENT_DIR` selects a different Pi agent directory when set.

## Installation Matrix

```text
  Package                          Project  Global
  supi-code-intelligence ★         [x]      [-]
› supi-web ★                       [ ]     >[+]
  Obsolete · remove recommended
  supi-claude-md remove            [!]      ( )
```

- A checkbox represents a direct declaration in that scope, not effective capability availability.
- `[x]` keeps a declaration, `[+]` adds one, `[-]` removes one, and `( )` marks a cell that cannot change. The status line counts pending changes.
- `[!]` marks a kept obsolete declaration. Removal is recommended; press Space to mark it `[-]`. The status line counts obsolete declarations still kept.
- `★` marks Recommended packages. Beta and opt-in packages are tagged next to their name.
- Colors follow the terminal's color support and honor `NO_COLOR`.
- Project uses `<project>/.pi/settings.json`. Global uses Pi's agent settings.
- The matrix starts from current declarations, not a preset.
- Clearing Project does not disable a global declaration. Filters and bundled extensions can also affect which capabilities load.
- Existing pins and resource filters remain unchanged unless their declaration is removed.
- New declarations use unpinned official npm sources. Use Pi for later updates.

| Key | Action |
| --- | --- |
| Up / Down | Select a package |
| Left / Right | Select Project or Global |
| Space | Change the focused checkbox |
| `r` | Replace the focused column with Recommended |
| `a` | Replace the focused column with All current packages |
| `c` | Clear editable declarations in the focused column |
| Enter | Review exact scoped changes |
| `y` in review | Confirm and apply |
| `e` in review | Return to editing |
| PgUp / PgDn / Home / End in review | Scroll the review by page or to its start or end |
| Escape / Ctrl-C | Cancel |

Use a terminal with at least 60 columns and 12 rows. Rows and the review scroll. Bracketed paste cannot edit or confirm a draft.

Recommended contains the nine release-stack packages. All also includes beta packages, DevTools, Consulting, and Prompt Improver. Presets replace the draft for one column only; review can therefore include removals.

## Removal and failures

- Normal removal uses `pi remove` in the selected scope. It does not purge SuPi configuration, credentials, sessions, reports, or local checkouts.
- Known obsolete standalone declarations have removal-only cells. They cannot be added to a new scope.
- Recognized Git/local SuPi installations and legacy root installations block their scope. Remove the conflicting source with Pi before using the matrix. The installer does not migrate it.
- Unknown and unrelated declarations remain unmanaged and unchanged.
- Settings and trust are checked again before and between commands. An observed external edit stops new commands and requires a new review.
- Additions run before removals. A failed command does not stop independent changes, including a removal in the other scope of the same row.
- **A failed destination install can still be followed by source removal, leaving neither declaration.** There is no automatic rollback.
- Cancellation stops new commands and stops the active child where possible. The final report lists successes, failures, unattempted operations, and observed declarations.

Run `/reload` or restart Pi after package changes.

## Agent skills

SuPi also publishes agent skills through [skills.sh](https://skills.sh). The installer does not manage them; it prints these commands in `--help`, `--dry-run`, and after a successful run:

```sh
npx skills add mrclrchtr/supi -a pi --skill claude-md-improver claude-md-revision commit     # Project
npx skills add mrclrchtr/supi -a pi -g --skill claude-md-improver claude-md-revision commit  # Global
```

Use `supi-skills` to control installed skills. When the review removes an obsolete declaration, it names its replacement, for example the skills that replaced `supi-claude-md`.

## Read-only inventory

```sh
npx @mrclrchtr/supi-installer@latest --dry-run
```

This prints current declarations and scope restrictions without a terminal or package changes. It still requires Pi and saved project trust. It is not a scripted target selection or an update/repair command.

Use `--help` or `--version` without a trust requirement. Unattended package changes are not supported.

## Design

The [installer contract](../../docs/conventions/installer.md) describes the full design and its verification requirements.
