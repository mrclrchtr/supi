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

Before repeating a review — including a fresh review after changes, `continue`, `verify` or escalation — read [FOLLOW-UP.md](FOLLOW-UP.md) before choosing the target or scope.

## Process

### 1. Pin the fixed point

Whatever the user said is the fixed point (a commit SHA, branch name, tag, `main`, `HEAD~5`, etc.). If they didn't specify one, ask for it.

From the target working tree, run `sh "<skill-directory>/scripts/inspect.sh" "<fixed-point>"` using this skill's absolute directory. Stop on failure or `Change: empty`. Use the reported endpoints, commits and status instead of repeating probes.

Commit markers: `+` new patch, `M` merge (not patch-checked), `-` equivalent patch already on the fixed point. For any `-`, stop before step 2: ask the user to rebase onto the fixed point first or confirm reviewing those commits anyway.

The statistics cover tracked files only. Inspect the actual change from the repository root: `git diff <merge-base> <HEAD-sha> --` for clean status, otherwise `git diff <merge-base> --` plus every untracked file. If paths were truncated, list them all with `git status --porcelain=v1 --untracked-files=all`.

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

Default to the full change. Immediately before dispatch run `sh "<skill-directory>/scripts/inspect.sh" "<fixed-point>" --check "<freshness>"` with the reported Freshness value. Stop on failure; if endpoints or status changed, inspect again before dispatch. This compares status, not file contents; it never replaces reading the diff or Review snapshot verification.

- Clean status: set `target.committed.from` to the reported merge base and `target.committed.to` to the reported HEAD.
- Any staged, unstaged or untracked changes: set `target.workingTree.from` to the reported merge base.

In `sharedContext` for a fresh Review, give the actual comparison commands and in-scope commits, relevant prior decisions with rationale and new evidence, not old reports. Direct reviewers to verify conflict resolutions and interactions with changed dependencies or a new base even if the topic patch looks identical. Reopen accepted decisions only on new evidence. Report new correctness and safety defects even outside edited lines; focus paths are advisory. A new style preference on unchanged text is not a blocker without a concrete requirement or consequence.

Keep a compact review record: original base, last full assessment, actual comparison endpoints, any uncommitted snapshot, `followUpId` when available, task conversation references, axes and outcomes, finding dispositions and accepted decisions with reasons. Report what was checked and what was not rechecked. A verdict covers only the actual target.

Never automatically restart a failed or blocked review.

The Review supplies repository instruction files for changed paths. For fresh tasks add the applicable standards from step 3 to Standards and the spec from step 2 to Spec:

- For repository documents, use `sources` with paths relative to the frozen after state, e.g. `[{"path":"docs/standards.md","section":["Frontend","Tests"]}]`.
- For GitHub.com issue bodies, add `{"githubIssue":"owner/repo#123","section":["Acceptance"]}` to each relevant task's `sources` instead of quoting the text. Omit `section` for the whole body. Each Review fetches the latest body once per issue. Check reported changes before relying on earlier decisions.
- Quote other external criteria, including relevant issue comments, in the task's `instructions`. Add only change-specific guidance, not a checklist or axis brief.

**Review Pilot:** With the pilot on, for each fresh background change Review with full committed hashes, you MUST include all locally available, authorized slots in `secondOpinions.slots` on the primary `review_run` unless the user explicitly directs otherwise. Use the listed numbers once each, even across gaps. Never select by risk. Respect project trust and provider permissions: each slot can send private evidence and incur charges without another prompt. To skip all extras, omit `secondOpinions` and set `selectedSlots: []`. Never pair extras with working trees, follow-ups or fix checks.

Keep the primary tasks unchanged. Write one independent inline change assignment for all slots in `secondOpinions.instructions`, with applicable `secondOpinions.sources` as above. No profile or other reviewers' conclusions. Do not combine `secondOpinions` with `selectedSlots`, `additionalReviewer` or `primaryExecutionId`. For an authorized retry of an interrupted slot with a `resumeId`, use `tasks: [{ resume: { resumeId } }]` alone. Use `additionalReviewer` separately for an explicitly requested standalone extra (even with the pilot off) or an authorized fresh retry when no resume is available. For a fresh retry, pass the measured primary Review ID as `primaryExecutionId`, the same full committed endpoints and the same inline task. Never wait for extras to present, assess or act on the primary.

Collect each extra separately. Verify every finding against the frozen change, even if already fixed. Check current relevance separately. Follow the user's instructions and the Post-Review Policy; fix only confirmed, applicable, non-duplicate issues when authorized. Report extras separately without changing primary verdicts. When prompted, submit one combined `review_feedback` per complete Review with findings across all its tasks. Link duplicate causes across complete reports using `duplicateOf.executionId`; correct earlier assessments if needed. Feedback never gates work.

`review_run` runs in one of two modes:

- **Background (default in TUI and RPC):** grouped calls check all slots before starting the primary, then attempt parallel launches after the primary is measured. Keep every started batch even on slot failure or cancellation; never relaunch the group. Do not poll. On each Completion Notice use `agent_result` with that `batchId` for the overview and full report path. Run Finding Verification as the report's Post-Review Policy directs, then continue with step 5 for the primary.
- **Foreground (print and JSON, or `mode: "foreground"`):** the call waits and returns the overview and full report path directly. Run Finding Verification as its Post-Review Policy directs, then continue with step 5.

### 5. Aggregate

Use `## Standards`, `## Spec` and `## States` headings. Use `read` with the listed ranges for individual findings. Before presenting a full report, read the file in pages or use the inline fallback. Present full reports verbatim or lightly cleaned. For a skipped axis, say why it was skipped. Keep skipped and failed reviews distinct from reviews with no findings.

End with one line giving the finding count and worst issue (if any) within each completed axis. Do **not** merge or rerank findings across axes.

### 6. Before recommending completion or landing

- Account for every blocker: independent verification of the fix on the relevant revision (not just passing checks), explicit acceptance of the remaining risk by the authorized user, or evidence the finding is false or obsolete. Link duplicates to their resolution.
- Judge the entire delta since the last reviewed snapshot. Non-blocking findings alone need no repeat; behavior changes always need independent review. Reuse eligible reviews. For gaps or unclear impact, follow [FOLLOW-UP.md](FOLLOW-UP.md) and report what remains open.
- For purely editorial fixes (never requirements, agent instructions or machine-interpreted text), you may finish locally if all required axes completed and no blockers, verifications or mandatory reviews remain. Inspect the delta against the findings, require affected checks to pass and report local verification without extending the verdict.

## Why separate axes

A change can pass one axis and fail another:

- Code that follows every standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked but breaks the project's conventions → **Spec pass, Standards fail.**
- Code that meets both but leaves a user stranded after a deadline → **States fail.**

Reporting them separately stops one axis from masking the other.
