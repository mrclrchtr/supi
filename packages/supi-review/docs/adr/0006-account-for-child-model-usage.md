# Account for child-model usage

> **Status: Partially superseded.** `/supi-review` and the Planner Draft were removed; see the [package changelog](../../CHANGELOG.md). [Runtime ADR 0017](../../../supi-agent-runtime/docs/adr/0017-record-model-usage-at-task-completion.md) replaces the rule that all Reviewer usage is summed into the tool result.

Every isolated child run aggregates the complete Pi `Usage` records from its assistant turns, preserving cache, reasoning, token, and cost fields. Reviewer usage is attached to each Review Task and summed into `supi_review_run`; successful interactive Planner usage is recorded with the final `/supi-review` result. Failure and cancellation outcomes retain partial usage when available. The interactive slash-command renderer displays usage, but Pi currently provides no usage field for custom messages, so command-originated child usage cannot contribute to Pi's session accounting without an upstream API.
