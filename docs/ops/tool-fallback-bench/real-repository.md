# Results on a real repository

Part of the [tool fallback benchmark](../tool-fallback-bench.md), which describes the method.

2026-11-30, Pi 1.7.0, Sonnet 5.5 through `claude-code`, thinking `medium`, with `codemode`. Fixture `yargs/yargs@9588a764`, quick tasks, 3 runs per task and variant in one batch: 27 runs, 0.74 $ in total.

| Variant | Solved (95% interval) | Failed calls | Tool calls | Output tokens | Cost | Seconds | `edit` share | Runs that tried `sed -i`/`perl -i` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline` | 9/9 (70–100%) | 0.1 | 3.1 | 725 | 2.74 ¢ | 9.9 | 0% | 5 |
| `package` (`supi-pi-patches` as shipped) | 9/9 (70–100%) | 0.2 | 2.8 | 610 | 2.76 ¢ | 8.6 | 0% | 8 |
| `rules-v8-flat-scripts` | 9/9 (70–100%) | 0.1 | 4.6 | 838 | 2.74 ¢ | 10.7 | 9% | 3 |

Differences to `baseline`, mean ± standard error over 9 pairs:

| Variant | Solved, points | Failed calls | Tool calls | Output tokens | All tokens | Cost ¢ | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `package` | 0 ± 0 | +0.1 ± 0.2 | −0.3 ± 0.3 | −115 ± 43 | +766 ± 1117 | +0.03 ± 0.13 | −1.3 ± 0.6 |
| `rules-v8-flat-scripts` | 0 ± 0 | 0.0 ± 0.2 | +1.4 ± 0.4 | +112 ± 68 | +1954 ± 2441 | 0.00 ± 0.18 | +0.8 ± 0.9 |

- Every run produced exactly the reference change, with and without rules, also the block with `/`, `&`, quotes, and backslashes and the replacement next to places that look alike. Without rules Sonnet changed every file through `bash`.
- The rules move the two non-mechanical tasks to `edit` (9 of 9 files) and cost 1.4 tool calls per run. Cost and seconds do not differ beyond their error.
- The mechanical change stays a script under all three variants (93 of 93 files through `bash`).
- With 9 of 9 solved in each variant, the interval still reaches down to 70%: this run cannot show a difference in results smaller than that.
- A pilot run failed `change-distinct-lookalike` because the prompt said "indented by 4" and the run padded both sides. The prompt now names the left padding; three further runs solved it. The check found the difference; the cause was the prompt, not the tool.
