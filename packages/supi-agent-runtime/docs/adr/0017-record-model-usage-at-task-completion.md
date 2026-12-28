---
status: accepted
---

# Record model usage at task completion

Pi now supports model-attributed usage entries. For Delegation and Review, record each task's new usage by provider and model in its immediate parent at task completion. Record a later retrospective separately. Keep full task totals for reporting, but send only the remainder through the foreground tool result or a stored background collection receipt.

## Considered options

- Tool results alone, as in [ADR 0005](0005-account-for-all-agent-run-usage.md), hide the model and omit uncollected background work.
- Recording both the model entries and the full tool total would charge the same work twice. Summaries and nested tools without model identity stay on the tool-result path rather than guessing a model.
