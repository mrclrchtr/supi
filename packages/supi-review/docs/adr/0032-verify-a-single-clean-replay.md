---
status: accepted
---

# Verify a single clean replay without transferring the verdict

[ADR 0025](0025-separate-fix-verification-from-full-assessment.md) requires a fixed base because a direct comparison across a rebase mixes upstream changes with fixes. For [#974](https://github.com/mrclrchtr/supi/issues/974), allow one exception: the complete batch from a full Review with complete criteria coverage may verify a single replayed commit plus bounded corrections. Keep the original assignment and full checkpoint. Require exact new commit IDs, unchanged criteria, and the same branch-owned checkpoints and obligations. Prefer verifying before rebasing.

For reviewed A→B and current C→D, require A and C to be the sole parents of B and D respectively, and A to be the merge base of B and C. Recheck the original patch and current workspace receipt. Use [Git merge-tree](https://git-scm.com/docs/git-merge-tree) in private object storage to replay B on C, producing tree R. Require identical path, mode and blob transitions for A→B and C→R. Reject conflicts, missing evidence and empty corrections. Bound the combined upstream A→C and correction R→D patches to 16,000 bytes of inspectable text so the packet includes both in full, not summaries. Keep the integration C→D and direct B→D comparison available.

Identical patches and disjoint paths do not establish compatibility. Reviewers independently check interactions with upstream changes and trace each correction to prior obligations. For this and same-parent replacements ([#945](https://github.com/mrclrchtr/supi/issues/945)), supplement peer titles with the optional finding path and a short description excerpt from the exact predecessor. These are untrusted hints, never authorization, verdicts or evidence. Reconcile only the task's own references. Unrelated fixes, relevant changed behavior or uncertainty require full review; never dispatch it automatically.

An individual resume cannot authorize a new transition. Missing criteria, incomplete coverage or unverified obligations on the transition require full review: later deltas would omit the upstream evidence. Include outstanding obligations explicitly when starting fresh.

Record R on the transition and check it again on interrupted inspection resume. Later fix checks keep C pinned. Neither a second base change nor a full reassessment may silently reuse the original assignment on C: start a fresh full Review. Partial results never satisfy a required integration review.
