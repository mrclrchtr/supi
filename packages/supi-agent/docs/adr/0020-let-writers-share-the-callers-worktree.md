---
status: accepted
---

# Let writers share the caller's worktree

A Delegation Task may set `new.sharedWorktree: true` to run in the Shared Worktree: the caller's own worktree, next to the caller and any other agents. Such a task neither takes nor checks a Worktree Claim. It may share a multi-task batch with other tasks and runs in the background by default in TUI and RPC, like a writer that holds a lease. Some parallel tasks need the caller's checkout, for example a running dev server, uncommitted state, or ignored local files. A linked worktree per writer costs a checkout, an install, and a port, and two shell-capable tasks could otherwise not run side by side. The flag excludes `new.cwd` and `new.worktree`, applies to every profile, and has no effect for a Read-Only Profile. A Delegation Follow-Up keeps the choice. This extends [ADR 0013](0013-admit-parallel-writers-under-worktree-claims.md): writers without the flag keep its rules.

## Considered Options

- **Default writers in the caller's worktree to shared:** rejected. Colliding edits must be an explicit choice per task, not the result of an omitted `cwd`.
- **Allow at most one shared writer:** rejected. The use case is several shell-capable tasks against one checkout; one more writer would not cover it.
- **Let exclusive claims and shared tasks block each other:** rejected. The flag means accepting collisions, so a partial coordination rule would only suggest a safety it does not give.
- **Name the option after the parent:** rejected. The calling model does not know that it is a parent; the name describes the caller's own worktree.

## Consequences

- Nothing coordinates concurrent edits, Git index operations, or processes in the Shared Worktree. Tasks can overwrite each other's changes and the caller's.
- An exclusive writer without the flag can start while shared tasks run in the same worktree, and the reverse.
