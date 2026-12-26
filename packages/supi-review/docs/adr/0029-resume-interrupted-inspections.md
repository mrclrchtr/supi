---
status: accepted
---

# Resume interrupted inspections on the identical snapshot

> **Partially superseded by [ADR 0030](0030-resume-second-opinions.md).** Timeouts also qualify. Second Opinions retain their original model and thinking level instead of using current model settings.

A provider outage can leave a reviewer with substantial inspection work but no valid submission ([#878](https://github.com/mrclrchtr/supi/issues/878)). A Review Resume continues that one inspection explicitly, without adding automatic retries or treating partial work as a completed Review Checkpoint.

This supplements [ADR 0024](0024-require-target-evidence-before-submission-recovery.md). Submission Recovery can only submit or decline from existing evidence. A resume can inspect further: results already delivered since the interrupted attempt's Reviewer Packet remain current, but unanswered requests and evidence from a predecessor do not. A Review Follow-up instead starts a new inspection on a newly frozen target.

Keep the interruption separate from the last successful checkpoint under the [same delivery and retention rules](../../../../docs/conventions/review-engine.md#checkpoint-delivery). Restore the assignment, assessment scope and reconciliation obligations only on an identical reconstructed snapshot. Rejecting changed working trees avoids storing a second copy of private changes as a recovery patch. Reapply current trust and model settings rather than restoring old access; the saved history may therefore reach a different provider.
