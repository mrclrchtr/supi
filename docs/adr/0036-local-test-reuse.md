---
status: accepted
---

# Reuse local Tree-sitter test results in Land

Consecutive Land runs often repeat tests whose inputs did not change. Let hk reuse a successful run of the fixed `supi-tree-sitter` group in the same worktree, using explicit inputs maintained by SuPi. Keep the final check after rebase: caching the whole suite by Git tree would miss the base-dependent test selection and invalidate unrelated results.

We accept that an overlooked input can leave a stale pass on local `main`. CI independently runs the full regular suite with `HK_CACHE=0`. Follow the [local reuse rules](../conventions/testing.md#local-test-reuse) when adding test inputs. Evaluate the extra startup cost on misses before extending reuse to other groups.
