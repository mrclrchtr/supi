---
status: accepted
---

# Freeze GitHub issue criteria once per Review

Quoting issue requirements as in [ADR 0019](0019-embed-repository-instruction-files-in-reviewer-packets.md) can omit detail or preserve stale wording. Independent reviewer lookups can disagree. The Review Engine instead resolves each explicit GitHub issue once before dispatch and embeds each task's selection as Review Criteria, not instructions or Target Evidence.

Only a task can request this lookup with the caller's GitHub credentials. A reviewed commit must not trigger authenticated requests through a project profile. [ADR 0022](0022-resolve-review-profiles-from-the-frozen-target.md) still governs repository sources. Reviewers gain no tools.

Keep the reference, not a pinned issue version, across rounds. Refresh even for Fix Verification: a decision can change without a commit. Compare body and selection checksums with the direct predecessor, not retrieval times. A failed refresh stops the Review without replacing the checkpoint. Saved reviewer history can contain earlier selections; it is not a cache.

For [Fix Verification](0025-separate-fix-verification-from-full-assessment.md), explicit approval of the limitation in the current selection naming the decision maker is sufficient. This records the stated decision, not an independent check of identity or authority.
