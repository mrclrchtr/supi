# Changelog

## [23.1.0]

- Codemode scripts can use `output: "full"` to filter longer Bash batch results before returning them. Compact previews remain the default.

- Completed Bash batches now show labels or commands instead of numbered placeholders when Pi clips the preview. Batches with different commands no longer merge just because their previews match.

## [23.0.0]

- Running previews now show elapsed time. Compact rows keep file paths readable when arguments are clipped and prioritize Bash batch failure counts in narrow terminals.

- Clipped batches retain command outcomes, and exported results keep their status. Command history stays separate between sessions.

- Compact Codemode rows now show the script's opening comment and status instead of source code, shorten file paths, and highlight individual Bash command failures for recent batches.

## [22.0.0]

- **Breaking:** Collapsed Codemode rows now show compact summaries by default, previously provided by `supi-extras`. **Migration:** Set `codemode-view.compact` to `false` to keep Pi's native view. Existing preferences still apply.
- Collapsed Codemode rows now list Bash batch commands or their labels when space permits. Line breaks in commands appear as `↵`. The status icon applies to the whole batch.
- Codemode now points the agent to `tools.bash_batch()` for independent Bash commands. Get ordered exit statuses and compact previews that keep Unicode characters intact, with links to the full text ([#900](https://github.com/mrclrchtr/supi/issues/900)).
