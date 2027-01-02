# Repeated reviews

Follow project requirements. Decide what needs another review from the changes, risks and outstanding obligations. A fix, amend or rebase alone doesn't require one.

Reuse prior work where it still applies. After a rebase, distinguish upstream changes, replayed work and fixes. Check interactions even across different files.

Check bounded, low-risk fixes yourself, including affected callers and focused tests. Use a full review for conflicts, changed criteria or uncertain impact.

If only one fix needs independent review, give one fresh `review_run` task the finding, relevant evidence and effects to check. It covers only that assignment. Keep other obligations open.

Blockers require independent verification of the fix, evidence they don't apply, or explicit user acceptance of the risk. An unavailable verification method leaves obligations unchanged. A reviewer's `full_review_required` decision is binding.

Report the evidence, remaining risks and what you didn't recheck. Distinguish your own checks from independent verification. Neither extends a previous verdict to a new revision.
