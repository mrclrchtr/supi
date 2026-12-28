# Native TypeScript resource comparison

Use only after the user agrees to start extra local servers. Each pair starts two fresh servers sequentially, **in addition to** existing processes. Defer under acute memory pressure. Require a trusted project, macOS with `ps` or Linux with `/proc`, Node, and the same native TypeScript installation as the active route. If a prerequisite or the effective baseline is unknown, report **not checked**. Never install a dependency for this check.

1. Work from the server root. Locate the installed `@mrclrchtr/supi-lsp/package.json` (normally bundled under `@mrclrchtr/supi-code-intelligence/node_modules`) for its JSON-RPC transport. Identify the route's actual native `tsc` executable, e.g. via `lsof -a -p <pid> -d txt` on macOS or `/proc/<pid>/exe` on Linux. Verify the package, version and executable before running. A Node launcher or shell wrapper would measure the wrong process.
2. Select representative `.ts` or `.tsx` files from the affected projects and an exact exported symbol in one of them. Use the same files, order and revision throughout. This samples file diagnostics and a workspace-symbol query, not SuPi's full warm-up, editor overlays or build.
3. Reproduce the current server's Go settings in the command environment, including applicable project overrides. Leave unset values unset. Choose one distinct candidate JSON object with positive decimal **strings** for `GOGC` and/or `GOMAXPROCS`. Lower `GOGC` to trade CPU for memory or reduce parallelism to ease CPU contention. Respect available CPUs and container quotas. Keep `GOMEMLIMIT` constant: it is a soft runtime target, not an RSS cap.
4. From the server root run the following command three times sequentially, using absolute paths for the script (relative to this skill), manifest and executable. Quote each argument separately. Each server has a 60-second timeout. If it expires, retry with a smaller sample. No persistent settings change is needed.

```sh
node "$skill/scripts/typescript-lsp-benchmark.mjs" "$manifest" "$binary" "$candidateJson" "$symbol" "$file" "$anotherFile"
```

5. Compare paired medians: `rssKiB` is a single resident sample after the query, not peak or idle memory; cumulative CPU use is `cpuTime` from `ps` on macOS or `cpuTicks` from `/proc` on Linux (compare only on the same host), `warmMs` includes startup and diagnostics, and `symbolMs` times the query. The script checks matching diagnostics and symbol results within each pair. Reject failed runs, changing result counts, inconsistent gains or differences within measurement noise. Report the workload, profiles and trade-offs, including the baseline-first order. Do not extrapolate to other machines.
6. Only for a repeatable improvement, propose a minimal project `lsp.servers.typescript.env` patch. Warn that fixed parallelism may exceed capacity on smaller machines sharing the project. Preserve unrelated keys. Ask separately before applying; benchmark consent covers measurement only.
