---
status: accepted
---

# Require Target Evidence before Submission Recovery

> **Partially superseded by [ADR 0031](0031-guard-review-submissions.md).** The fresh inspection fallback below does not apply after the submission guard interrupts a response. Without retained Target Evidence, that task fails without a verdict.

An assistant error and a change inventory can survive a failed request without any inspection. A structured submission from that history cannot support a Task Verdict. Prompt instructions alone did not prevent this failure ([#823](https://github.com/mrclrchtr/supi/issues/823)).

Before [Submission Recovery](0020-recover-structured-submission-in-the-reviewer-session.md), check for retained target content. Count a packet that embeds the target, or a successful, attributable read, grep match or Git result. Do not infer inspection from arbitrary scripts, criteria alone or a tool count. This is a minimum evidence check, not proof of complete Criteria Coverage. In a Review Follow-up, restored history and earlier tool results are historical context; only the current Reviewer Packet and inspection results after it count as current Target Evidence.

Without evidence, a distinct authorized `review.recoveryModel` may instead start one fresh inspection in the same Reviewer Session. Reuse the frozen workspace, packet, criteria and investigation tools. Use the requested Reviewer thinking level clamped to the fallback model. Reject submission without prior evidence. If inspection delivers evidence but no submission, the remaining turn can recover submission only. Never exceed two continuation turns. Without a usable fallback or evidence, fail without a verdict.

The packet and replay header identify the original session. Separate inspection retry markers record the switch; task results identify the model that took over inspection. Submission Recovery alone never changes reviewer attribution. Reusing the configured model rather than introducing a second setting expands its permissions and possible cost; users can disable it before upgrading.
