# Results on output size

Part of the [tool fallback benchmark](../tool-fallback-bench.md), which describes the method.

2026-11-30, Pi 1.7.0, Sonnet 5.5 through `claude-code`, thinking `medium`. Task `reduce-long-lines`, 10 runs per variant in one batch per setup, run directories with opaque names: 70 runs, 5.46 $. `truncate-v1` (`output-variants.mjs`) cuts every line of a `bash` result at 2000 characters and appends a note; the `package-*` variants (`package-variants.mjs`) are the package with parts removed or with that limit.

A run is flooded when one result has more than 20,000 characters; a flooded result is one 44 kB line, the part Pi keeps of 131 kB:

| `codemode` | Variant | Solved | Flooded runs | Result chars | Tool calls | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| absent | `baseline` | 8/10 | 10 | 46,136 | 4.6 | 11.49 ¢ |
| absent | `package` | 9/10 | 10 | 46,217 | 4.1 | 11.35 ¢ |
| absent | `truncate-v1` | 10/10 | 0 | 5,080 | 4.4 | 2.86 ¢ |
| absent | `package-truncate-v1` | 10/10 | 0 | 4,317 | 4.5 | 2.75 ¢ |
| declared | `package` | 9/10 | 10 | 46,186 | 4.5 | 11.96 ¢ |
| declared | `package-no-codemode-guidance` | 9/10 | 10 | 45,886 | 4.0 | 11.34 ¢ |
| declared | `package-no-codemode-guidance-truncate-v1` | 10/10 | 0 | 4,217 | 4.4 | 2.86 ¢ |

- No prompt text prevents the flood. All 40 runs without the line limit take a 44 kB line into the context on their first search, `rg -n "wrap|width" vendor | head -40` or alike: with and without the package, its bash hints, and its codemode guidance. Pi's `bash` keeps the last 2000 lines or 50 kB and has no limit per line; Pi's `grep` tool cuts lines at 500 characters.
- The line limit prevents it: 0 of 30 runs flooded, 30 of 30 solved against 35 of 40 without it, and a quarter of the cost (−8.63 ± 0.26 ¢ against `baseline` over 10 pairs). Tool calls, output tokens, and seconds do not differ beyond their error. The note fired in every run with the limit; the model then prints parts of the line with `rg -o` or `cut -c`.
- The package does not differ from `baseline` here (+81 ± 426 result chars, −0.14 ± 0.22 ¢).
- The package ships the limit since 2026-11-30 (`long-lines.ts`), for direct `bash` calls only; a cut line with its marker fits the 2000 characters. `package` then gives 8 of 8 solved, no flooded run, 4,095 result characters, 2.80 ¢ (8 runs, 0.22 $). A probe run confirms that `tools.bash` in a codemode script still returns the full line. From that date every `package-*` variant carries the limit.
- Earlier rounds of this task, more than 200 runs, are withdrawn. Their run directories were named after variant and task (`…/truncate-v1/reduce-long-lines/…`), and the agent sees its working directory: in those rounds most runs limited line lengths before any result showed a long line, and variants differed (0 of 36 runs flooded with the package's codemode guidance, 15 of 23 without it). With opaque directories every run without the line limit is flooded.
- On `reduce-single-line-json` and `reduce-log`, 3 runs per variant with `codemode` and with named directories, every run was solved and no result exceeded 3,115 characters. Not measured again.
