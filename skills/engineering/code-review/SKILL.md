---
name: code-review
description: Review a diff for repository standards, spec compliance and relevant state transitions. Use for branch, PR or work-in-progress reviews, or when asked to "review since X".
---

Requires `review_run` with built-in change profiles. If it reports unavailable project overrides, stop for affected axes and ask the user to correct the profiles and `/reload`. If the tool or built-in support is missing, stop and ask the user to install (`pi install npm:@mrclrchtr/supi-review`) or update SuPi Review, then `/reload`. Do not substitute other reviewers.

Review the changes since a fixed point the user supplies:

- **Standards**: does the code conform to this repo's documented coding standards?
- **Spec**: does the code faithfully implement the originating issue / spec?
- **States**: what happens in each state the change can reach, including those the spec omits?

The issue tracker should have been provided to you. If not, tell the user to run `/setup-matt-pocock-skills`.

## Process

### 1. Pin the fixed point

Whatever the user said is the fixed point (a commit SHA, branch name, tag, `main`, `HEAD~5`, etc.). If they didn't specify one, ask for it.

The diff is `git diff --merge-base <fixed-point>` plus the untracked files (`git ls-files --others --exclude-standard`). List the commits with `git log <fixed-point>..HEAD --oneline`.

Before going further, confirm the fixed point resolves (`git rev-parse <fixed-point>`) and the diff is non-empty. A bad ref or empty diff should fail here, not inside a reviewer.

Then check for commits the fixed point already holds under other hashes: `git cherry -v <fixed-point> HEAD`. Lines starting with `-` mark commits whose patch is already on the fixed point, for example commits rebased and landed from another checkout. If any appear, stop before step 2 and tell the user: rebase onto the fixed point first, which drops them, or confirm reviewing them anyway.

### 2. Identify the spec source

Look for the originating spec, in this order:

1. Issue references in the commit messages (`#123`, `Closes #45`, GitLab `!67`, etc.). Resolve the repository and number. Use the tracker workflow when you need more detail.
2. A path the user passed as an argument.
3. A spec file under `docs/`, `specs/`, or `.scratch/` matching the branch name or feature.
4. If nothing is found, ask the user where the spec is. If they say there isn't one, record "no spec available".

### 3. Identify the standards sources

Search the repo for every file that documents how code should be written. When `CODING_STANDARDS.md` or `CONTRIBUTING.md` exists, it must be on the list.

### 4. Select and run the reviewers

Always run **Standards**. Run **Spec** only when a spec is available.

Decide whether to run **States** before dispatch. Inspect the diff from step 1, including the contents of untracked files. Run States, even without a spec, if the change adds or modifies a status or state field, a call to an external system, or a multi-step write. Otherwise skip it. Changing only how a query filters existing state does not qualify.

Call `review_run` and `agent_result` directly as top-level tools, never through Codemode. Run one Review with parallel tasks, one per selected axis. For fresh tasks set `mode: "change"` and each task's `id` and `profile` to the exact axis ID: `standards`, `spec` or `states`. If the user or project explicitly selects another profile for an axis, use that profile instead. Report unavailable or invalid selections; never silently substitute a different profile.

Default to the full change: resolve `to` with `git rev-parse HEAD` and `from` with `git merge-base <fixed-point> <to>`. Keep all applicable axes and criteria even for a narrow fix review. Before dispatch, run `git status --porcelain --untracked-files=normal` and stop if it fails.

- Empty output: set `target.committed.from` and `target.committed.to` to the resolved SHAs.
- Any staged, unstaged or untracked changes: set `target.workingTree.from` to the resolved `from` SHA so the review includes them.

Before repeating a review, state the previous and proposed targets (base, tip and uncommitted changes), material differences and why you chose the following scope:

1. **Full change by default.** Start fresh for independence, a changed base, requirements or assignment, missing axis coverage, a dirty or uncertain predecessor, rewritten history outside the sibling case below or unclear impact. A required full integration review always covers the entire change. For an explicit same-reviewer reassessment, use `tasks: [{ continue: { conversationId } }]` only for a compatible assignment covering the required target. `continue` always reassesses the entire original assignment, even after partial results.
2. **Focused fixes** only when user and repository instructions allow it, no full or independent review is required, every currently applicable axis completed previously (even with findings), base, requirements and assignment are unchanged, and the nonempty delta has bounded impact. Choose by the last reviewed snapshot:
   - **Ancestor:** It exactly matched a commit ancestral to HEAD. Include staged, unstaged and untracked changes. Only on this path, without a checkpoint and under the same safeguards, start a fresh review with the exact previous tip as `from`. This assesses the fix diff in full, not the integration target.
   - **Sibling commits (amend):** Require distinct exact clean tips with the same sole parent, verifiable Git objects and patches, unchanged criteria including repository instructions, and valid checkpoints back to a full review for every applicable axis. Compare the tips directly. No checkpoint means full review, never a fresh sibling diff. If the correction is empty, do not transfer the previous verdict. A verdict on the new commit requires full review.
     Before dispatch, trace every change to a prior finding or open obligation across the applicable axes, or to a necessary follow-on. Choose full review for unrelated edits even if bounded, or uncertain attribution or impact. Keep other reviewers' verdicts private. Each reviewer independently checks every change, callers and dependencies and reports `unbounded` for the same exceptions.
   - **All axes of one Review:** Copy `followUpId` from its foreground or collected report into `tasks: [{ verify: { followUpId: "fixcheck-…", dispositions: [{ taskId: "standards", ref: "F1", status: "fixed", reason: "Validate before pagination." }] } }]`. This must be the only task. Set the new `target` at the top level. Omit unknown claims; identify each by task and reference. If the report gives `verificationUnavailable` or the handle fails, report why. Never retry with fewer axes, substitute a replay ID or regroup tasks after a resume.
   - **Individual change task:** Use `tasks: [{ verify: { conversationId } }]`, including for **States**. `state` tasks are full-only. Pass known claims inside `verify.dispositions`, e.g. `[{ ref: "F1", status: "fixed", reason: "Validate before pagination." }]`.

For both forms, keep the original `from` across repeated amends and descendant commits: after A→B and verification at C, check C→D in the context of A→D. Check affected callers and dependencies even outside edited lines, regressions and changed criteria. Cite authorization for `accepted`. Claims are context, not proof or assignment edits. On `full_review_required`, preserve blockers and open obligations and ask whether to run a full review. Never bypass escalation with another verification or fix diff, or automatically restart a failed or blocked review.

In `sharedContext` for a fresh Review, give the actual comparison commands and in-scope commits, relevant prior decisions with rationale, finding dispositions and new evidence, not old reports. Direct reviewers to verify fixes, conflict resolutions and interactions with changed dependencies or a new base even if the topic patch looks identical. Reopen accepted decisions only on new evidence. Report new correctness and safety defects even outside edited lines; focus paths are advisory. A new style preference on unchanged text is not a blocker without a concrete requirement or consequence.

Keep a compact review record: original base, last full assessment, actual comparison endpoints, any uncommitted snapshot, `followUpId` when available, task conversation references, axes and outcomes, finding dispositions and accepted decisions with reasons. Report what was checked and what was not rechecked. A verdict covers only the actual target: neither a fix-diff review nor a follow-up pinned to its narrower base satisfies a required full integration review.

For `continue` and `verify`, supply no sibling fields on the task. For per-task follow-ups use the `conversationId` from the latest collected completed task result on the active session branch: a delivered foreground result, or a background Review after `agent_result` collection. Collect before following up; do not advance while a successor is running or its completed background result is uncollected. Repeated collection of a completed Review returns the same report without advancing the conversation, and a failed, canceled or timed-out attempt leaves the last successful checkpoint usable. Selecting one reviewer does not rerun its siblings; a fresh sibling in the same Review gets the batch scope and shared context but no saved history. Follow-ups in one Review must agree on repository, scope and shared context, and change follow-ups share one pinned base.

A follow-up preserves the original task id, mode, instructions, profile, sources, scope, shared context and repository, then freezes a new Review Target and re-resolves current profile contents, criteria sources and repository instruction files. Revised criteria govern the assessment; changed, added or removed criteria and instruction files appear in the packet and report, and missing or unusable required inputs fail explicitly while keeping the previous checkpoint usable. For change tasks, only the original resolved before commit is allowed: omit `from` or resolve it to that commit, even when the original ref moved. A different or unavailable base or changed assignment inputs fail and need a fresh Review; an empty change fails until there is a canonical change. State follow-ups stay state-only and reject `from`. Historical messages, evidence and reported test claims never satisfy current Target Evidence: the reviewer must inspect the new frozen target.

The reviewer reconciles each direct predecessor finding and carried unverified obligation by stable reference (`F1`, …) with one explained disposition: `open` linked to a current finding, `resolved` (fix verified), `not_applicable` (why it no longer applies), `accepted` (authorized limitation, not a fix, in verification) or `unverified` (evidence gap). Missing, unknown, duplicate or inconsistent entries are rejected. Historical entries are not current findings and do not change finding counts; an `unverified` obligation carries into the next follow-up and yields `incomplete` in a full review unless a current blocker yields `issues`. Closed entries are not reconciled again. A follow-up does not replace Finding Verification: run it against the live checkout as the report's Post-Review Policy directs.

The Review supplies repository instruction files for changed paths. For fresh tasks add the applicable standards from step 3 to Standards and the spec from step 2 to Spec:

- For repository documents, use `sources` with paths relative to the frozen after state, e.g. `[{"path":"docs/standards.md","section":["Frontend","Tests"]}]`.
- For GitHub.com issue bodies, add `{"githubIssue":"owner/repo#123","section":["Acceptance"]}` to each relevant task's `sources` instead of quoting the text. Omit `section` for the whole body. Each Review, including integration, `continue` and `verify`, fetches the latest body once per issue. Check reported changes before relying on earlier decisions.
- Quote other external criteria, including relevant issue comments, in the task's `instructions`. Add only change-specific guidance, not a checklist or axis brief.

**Review Pilot:** With the pilot on, you MUST record all locally available, authorized slots in `selectedSlots` on each fresh committed primary change Review and launch every recorded slot unless the user explicitly directs otherwise. Use the listed slot numbers, even across gaps (`[]` for none). Never select by risk or pair extras with working trees, follow-ups or fix checks. With the pilot off, run a standalone extra only on explicit user request. Respect project trust and provider permissions, including for private repositories: each slot can send evidence and incur charges without another prompt.

After the primary starts, launch each selected slot in a separate background `review_run` with `additionalReviewer`, the measured primary Review ID as `primaryExecutionId`, the same full committed endpoints and one fresh inline change task without a profile. Give independent instructions, not other reviewers' conclusions. Never wait for extras to present, assess or act on the primary.

Collect each extra separately. Verify every finding against the frozen change, even if already fixed. Check current relevance separately. Follow the user's instructions and the Post-Review Policy; fix only confirmed, applicable, non-duplicate issues when authorized. Report extras separately without changing primary verdicts. When prompted, submit one combined `review_feedback` per complete Review with findings across all its tasks. Link duplicate causes across complete reports using `duplicateOf.executionId`; correct earlier assessments if needed. Feedback never gates work.

`review_run` runs in one of two modes:

- **Background (default in TUI and RPC):** the call returns a handle once the Review Target is frozen. Launch any selected extras before ending your turn; do not poll. When the Completion Notice arrives, collect the overview and full report path with `agent_result` and its `batchId`, run Finding Verification as the report's Post-Review Policy directs, then continue with step 5.
- **Foreground (print and JSON, or `mode: "foreground"`):** the call waits and returns the overview and full report path directly. Run Finding Verification as its Post-Review Policy directs, then continue with step 5.

### 5. Aggregate

Use `## Standards`, `## Spec` and `## States` headings. Use `read` with the listed ranges for individual findings. Before presenting a full report, read the file in pages or use the inline fallback. Present full reports verbatim or lightly cleaned. For a skipped axis, say why it was skipped. Keep skipped and failed reviews distinct from reviews with no findings. For a follow-up, keep Review Criteria changes, current findings and predecessor reconciliation or carried obligations separate; do not count historical entries as current findings, and report the Review Engine's verdict or partial outcome unchanged.

Label each Fix Verification **partial**, never a verdict or a full pass, even across repeated rounds. Lead with unresolved findings and new regressions. State what was verified, remains unverified or was not reassessed, and retain accepted limitations with reasons. Keep detailed reconciliation available on request.

End with one line giving the finding count and worst issue (if any) within each completed axis. Do **not** merge or rerank findings across axes.

## Why separate axes

A change can pass one axis and fail another:

- Code that follows every standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked but breaks the project's conventions → **Spec pass, Standards fail.**
- Code that meets both but leaves a user stranded after a deadline → **States fail.**

Reporting them separately stops one axis from masking the other.
