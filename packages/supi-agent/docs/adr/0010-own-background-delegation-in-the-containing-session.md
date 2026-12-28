---
status: accepted
---

# Own background delegation in the containing session

For read-only Agent Profiles, make Delegation Batches background by default in TUI and RPC so the parent can continue. Keep each batch owned by its session and launch branch, and cancel it on parent abort or loss of ownership. [Runtime ADR 0017](../../../supi-agent-runtime/docs/adr/0017-record-model-usage-at-task-completion.md) supersedes collection-only accounting now that Pi can record model usage at task completion.

## Consequences

- This decision supersedes [ADR 0008](0008-keep-agent-runs-foreground-and-awaited.md).
- Preserve the mutation restrictions in [ADR 0001](0001-limit-parallel-delegation-to-read-only-profiles.md).
- [ADR 0013](0013-admit-parallel-writers-under-worktree-claims.md) supersedes ADR 0001: a Mutation-Capable Delegation Task that holds a lease on its own linked worktree runs in the background like a read-only task. A writer in the main worktree or the parent's worktree stays foreground.
- Background runs do not survive session shutdown or restart.
- The [background delegation design](../background-delegation.md) defines the execution, delivery, cancellation, capacity, and accounting contracts.
