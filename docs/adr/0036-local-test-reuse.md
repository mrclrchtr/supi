---
status: accepted
---

# Reuse local Tree-sitter test results in Land

Consecutive Land runs often repeat tests whose inputs did not change. Let hk reuse a successful run of the fixed `supi-tree-sitter` group in the same worktree, using explicit inputs maintained by SuPi. Keep the final check after rebase: caching the whole suite by Git tree would invalidate unrelated results. Land now selects the full regular suite, so the original concern about base-dependent test selection no longer applies.

Tree-sitter tests use Core path and debug helpers, Code Runtime, shared Vitest setup and package fixtures. They load vendored WASM grammars, run package maintenance scripts and spawn the LaTeX survival probe (Node and the host's `ps`). Include the package trees, shared test utilities, Vitest project selection and launcher in the cache inputs. Manifests, pnpm configuration (including an optional root `.npmrc`), lockfiles and mise pins represent installed dependencies and tools, not local overrides.

We accept that an overlooked input can leave a stale pass on local `main`. CI independently runs the full regular suite with `HK_CACHE=0`. Follow the [local reuse rules](../conventions/testing.md#local-test-reuse) when adding test inputs. Evaluate the extra startup cost on misses before extending reuse to other groups.
