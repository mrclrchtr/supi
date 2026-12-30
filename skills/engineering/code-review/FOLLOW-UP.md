# Repeated reviews

Blockers require independent verification of the fix, evidence they don't apply, or explicit user acceptance of the risk. Passing tests alone is insufficient.

Judge the entire delta, not finding severity. Reuse prior reviews for bounded fixes. When findings repeat a failure pattern, address the root cause and add systematic regression coverage before reviewing again. Behavior changes beyond the bounded fix require independent review. Purely editorial fixes need only local checks if no review obligations remain.

## Choose the scope

**A clean rebase alone does not require another review.** Distinguish task edits from base changes. Repeat a review only if the task edits or explicit instructions require it, or changes on the new base introduce a concrete risk to the reviewed behavior. Prefer verifying bounded fixes before rebasing.

If another review is needed, state the previous and proposed targets (base, tip and uncommitted changes), material differences and why you chose the following scope:

1. **Prefer focused follow-ups for bounded fixes.** Every applicable axis must have completed previously (even with findings). Require an unchanged base, requirements and assignment, and a nonempty delta with bounded impact. Match the last clean reviewed snapshot to one of these commit relationships, then choose a verification method:
   - **Ancestor:** It exactly matched a commit ancestral to HEAD. Include staged, unstaged and untracked changes. Only on this path, without a checkpoint and under the same safeguards, start a fresh review with the exact previous tip as `from`. This assesses the fix diff in full, not the integration target.
   - **Sibling commits (amend):** Require distinct exact clean tips with the same sole parent, verifiable Git objects and patches, unchanged criteria including repository instructions, and valid checkpoints back to a full review for every applicable axis. Compare the tips directly. No checkpoint means full review, never a fresh sibling diff. If the correction is empty, do not transfer the previous verdict. A verdict on the new commit requires full review.
     Before dispatch, trace every change to a prior finding or open obligation across the applicable axes, or to a necessary follow-on. Choose full review for unrelated edits even if bounded, or uncertain attribution or impact. Keep other reviewers' verdicts private. Each reviewer independently checks every change, callers and dependencies and reports `unbounded` for the same exceptions.
   - **All axes of one Review:** Copy `followUpId` from its foreground or collected report into `tasks: [{ verify: { followUpId: "fixcheck-…", dispositions: [{ taskId: "standards", ref: "F1", status: "fixed", reason: "Validate before pagination." }] } }]`. This must be the only task. Set the new `target` at the top level. Omit unknown claims; identify each by task and reference. If the report gives `verificationUnavailable` or the handle fails, report why. Never retry with fewer axes, substitute a replay ID or regroup tasks after a resume.
   - **Individual change task:** Use `tasks: [{ verify: { conversationId } }]`, including for **States**. `state` tasks are full-only. Pass known claims inside `verify.dispositions`, e.g. `[{ ref: "F1", status: "fixed", reason: "Validate before pagination." }]`.

2. **Repeat a full review** when scope, requirements or risk materially change, the safeguards above fail, or instructions require a full or independent review. Start fresh for independence or a changed base or assignment. For an explicit same-reviewer reassessment of a compatible assignment, use `tasks: [{ continue: { conversationId } }]`. `continue` always reassesses the entire original assignment, even after partial results.

For both forms of `verify`, keep the original `from` across repeated amends and descendant commits: after A→B and verification at C, check C→D in the context of A→D. Check affected callers and dependencies even outside edited lines, regressions and changed criteria. Cite authorization for `accepted`. Claims are context, not proof or assignment edits. On `full_review_required`, preserve blockers and open obligations and ask whether to run a full review. Never bypass escalation with another verification or fix diff.

Keep all applicable axes and criteria even for a narrow fix review. Neither a fix-diff review nor a follow-up pinned to its narrower base satisfies a required full integration review.

## Prepare the review

Use top-level `sharedContext` only when every task is fresh. For a fresh review after changes, include finding dispositions there and direct reviewers to verify fixes.

If any task uses `continue` or `verify`, omit `sharedContext` for the whole call. Even fresh tasks in that call inherit the saved context. Explain the delta and scope in your message to the user, not in the tool arguments. Put known fix or acceptance claims in `verify.dispositions`. If the assignment changes, start a fresh review with all required criteria and axes.

For `continue` and `verify`, supply no sibling fields on the task. For per-task follow-ups use the `conversationId` from the latest collected completed task result on the active session branch: a delivered foreground result, or a background Review after `agent_result` collection. Collect before following up; do not advance while a successor is running or its completed background result is uncollected. Repeated collection of a completed Review returns the same report without advancing the conversation, and a failed, canceled or timed-out attempt leaves the last successful checkpoint usable. Selecting one reviewer does not rerun its siblings; a fresh sibling in the same Review gets the batch scope and shared context but no saved history. Follow-ups in one Review must agree on repository, scope and shared context, and change follow-ups share one pinned base.

A follow-up preserves the original task id, mode, instructions, profile, sources, scope, shared context and repository, then freezes a new Review Target and re-resolves current profile contents, criteria sources and repository instruction files. Revised criteria govern the assessment; changed, added or removed criteria and instruction files appear in the packet and report, and missing or unusable required inputs fail explicitly while keeping the previous checkpoint usable. For change tasks, only the original resolved before commit is allowed: omit `from` or resolve it to that commit, even when the original ref moved. A different or unavailable base or changed assignment inputs fail and need a fresh Review; an empty change fails until there is a canonical change. State follow-ups stay state-only and reject `from`. Historical messages, evidence and reported test claims never satisfy current Target Evidence: the reviewer must inspect the new frozen target.

## Reconcile and report

The reviewer reconciles each direct predecessor finding and carried unverified obligation by stable reference (`F1`, …) with one explained disposition: `open` linked to a current finding, `resolved` (fix verified), `not_applicable` (why it no longer applies), `accepted` (authorized limitation, not a fix, in verification) or `unverified` (evidence gap). Missing, unknown, duplicate or inconsistent entries are rejected. Historical entries are not current findings and do not change finding counts; an `unverified` obligation carries into the next follow-up and yields `incomplete` in a full review unless a current blocker yields `issues`. Closed entries are not reconciled again. A follow-up does not replace Finding Verification: run it against the live checkout as the report's Post-Review Policy directs.

For a follow-up, keep Review Criteria changes, current findings and predecessor reconciliation or carried obligations separate; do not count historical entries as current findings, and report the Review Engine's verdict or partial outcome unchanged.

Label each Fix Verification **partial**, never a verdict or a full pass, even across repeated rounds. Lead with unresolved findings and new regressions. State what was verified, remains unverified or was not reassessed, and retain accepted limitations with reasons. Keep detailed reconciliation available on request.
