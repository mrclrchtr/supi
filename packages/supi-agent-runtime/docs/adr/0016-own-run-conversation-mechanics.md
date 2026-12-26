---
status: accepted
---

# Own Run Conversation mechanics in the runtime

Agent and Review both let a later Agent Run continue saved context. Each reads checkpoint chains from the session branch, keeps two runs from continuing the same conversation, and stores each checkpoint once, in separate code with separate fixes. The runtime will own these mechanics for both. This partially supersedes [ADR 0014](0014-own-background-run-batches-and-result-collection.md), which left conversations and checkpoints with Agent. Planned in [#939](https://github.com/mrclrchtr/supi/issues/939); until then, both packages use their own code.

Owners keep the policy: record format and location, domain checks between two checkpoints, which results must be collected first, wording, and result format. The runtime learns no Review or Delegation concepts.

A lock is derived from the owner's Run Batches and the active branch each time it is needed. It is not tracked as separate state, because tracked state must be updated at every start, settlement, collection and branch change, and can go stale.

## Considered options

- **Keep both implementations.** Rejected: they already follow different rules after a rewind, and a fix in one does not reach the other.
- **Share only locking and delivery.** Rejected: both need the current chain for every decision, so owners would keep passing it in.
- **Wire the module in through Run Batch registration.** Rejected: Agent and Review bundle separate runtime copies. An older copy that loads first would ignore the new option silently, and conversations would run without locks.
- **One call that wraps start, execution and delivery.** Rejected: Agent admission, Worktree Claims and leases would have to move into its callbacks.

## Consequences

- After returning to a point between a background launch and its collection, both owners require collection before the conversation can continue. To discard that result instead, return to a point before the launch.
- Every run that can continue a conversation must be a Run Batch, including a foreground Review.
- Stored records do not change, so existing sessions stay usable.
- A Plan Critic keeps its own simpler chain.
