# Account for all Agent Run usage

Each Agent Run Outcome aggregates every Pi Usage record billed inside its owned session: assistant turns, nested-model tool results, compaction, and branch-summary calls, preserving optional reasoning/cache and cost fields. [ADR 0017](0017-record-model-usage-at-task-completion.md) replaces the original tool-result-only reporting rule. The aggregate still describes the complete run.
