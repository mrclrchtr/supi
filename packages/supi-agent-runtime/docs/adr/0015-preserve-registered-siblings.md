---
status: accepted
---

# Preserve registered batches during an interrupted grouped launch

A grouped Review launch starts the Primary Review before preparing Second Opinions. Canceling the remaining preparation should not discard work already started. This partially supersedes the parent-abort rule in [runtime ADR 0014](0014-own-background-run-batches-and-result-collection.md) and [Review ADR 0018](../../../supi-review/docs/adr/0018-run-reviews-in-the-background-by-default.md).

An owner can mark sibling batches as part of one pending launch. If the parent aborts during that launch, registered siblings keep running through settlement of that parent operation and can still incur charges. Completion Notices remain paused until user input. A later parent abort, explicit cancellation, loss of branch ownership or session shutdown still stops the work. Delegation Batches do not opt in.
