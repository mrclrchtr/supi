# Changelog

## [22.0.0]

- **Breaking:** The global **Context** Agent Tool setting (`context_report`) now follows Pi's agent directory. **Migration:** If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, copy the settings you want from `~/.pi/agent/supi/config.json` into `<agent-dir>/supi/config.json` and run `/reload`. The default path is unchanged.

## [19.0.0]

- With codemode on, the `resolves to` line that Pi appends to the `context_report` description in every request shrinks from 545 to 357 characters (about 135 to 90 estimated tokens). The output schema is one object instead of three variants that each repeated the ten capacity fields: `attribution` and `attributionFile` are optional and documented with the case they belong to. The returned values are unchanged; only the type that `describeTool()` shows is looser ([#727](https://github.com/mrclrchtr/supi/issues/727)).

## [18.0.0]

- **Breaking:** `context_report` full mode now attributes what the last request sent ([#723](https://github.com/mrclrchtr/supi/issues/723)). The system prompt was counted twice before, and most of it landed in `other`; all categories were then scaled to the measured total. Now every category is counted once: `toolDeclarations` is its own category, `other` is now `otherMessages`, all estimates are multiplied by `calibrationFactor` (measured input of the latest request divided by its chars/4 estimate), and `unattributed` holds the small rest between the measured total and the estimates. `promptSections` lists each section with its source and per-tool, per-skill, and per-file parts, and `toolDeclarations` lists each declaration as sent, including codemode's additions, with its source (`pi` for Pi's own tools). Hidden tools and skills are no longer listed.

  **Migration:** in scripts that read the full result, replace `systemPromptBreakdown`, `toolDefinitions`, and `scaled` with `promptSections`, `toolDeclarations`, and `calibrationFactor` plus `categories.unattributed`, and rename `categories.other` to `categories.otherMessages`. Skills, instruction and context files, and appended prompt text are now parts of the `skills`, `project_context`, and `addendum` sections; the line counts and global/project origins of files remain only in `/supi-context`. `/supi-context` reports saved by earlier versions show a notice; run `/supi-context` again.
- `context_report` full mode names the package that defines each SuPi prompt section and tool in a new `owner` field, also on the per-tool parts of the `rules` and `tools` sections ([#735](https://github.com/mrclrchtr/supi/issues/735)), and each tool declaration reports in `activation` whether a SuPi setting turned it on, which setting, and from which scope (project, global, or default) ([#733](https://github.com/mrclrchtr/supi/issues/733)). `/supi-context` shows the owner instead of the install source, so SuPi tools no longer appear as `..` in a development install.
- `/supi-context` aligns its columns, labels them, and explains them: the tables for the system prompt and tool declarations get column headers, a `from` legend, and a share column for tool declarations. Sources that Pi loaded from a settings path, such as `..` in a development install, appear as `local:..`, and auto-discovered ones as `auto-discovered`.
- Turning **Agent Tool** on or off in `/supi-settings` now adds or removes `context_report` in the running session; `/reload` is no longer needed. The setting is also read from the session's working directory instead of the process directory.

## [13.0.0]

- Oversized `context_report` attribution files are now written to one private per-user directory, `$TMPDIR/supi-<uid>/`, instead of a new `supi-*` directory per call. Identical content reuses one file. SuPi never deletes these files; the OS temp purge does ([#597](https://github.com/mrclrchtr/supi/issues/597)).

## [12.0.0]

- Codemode now lists the `context_report` tool under a `context` namespace heading, so scripts can find them with `describeNamespace("context")` or `searchTools(query, { namespace: "context" })`. It is annotated read-only ([#582](https://github.com/mrclrchtr/supi/issues/582)).

## [11.3.0]

- Added package-specific release notes for live context-pressure and token-use reports.
