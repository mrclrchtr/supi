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

1. Issue references in the commit messages (`#123`, `Closes #45`, GitLab `!67`, etc.), fetched via the workflow in the tracker doc.
2. A path the user passed as an argument.
3. A spec file under `docs/`, `specs/`, or `.scratch/` matching the branch name or feature.
4. If nothing is found, ask the user where the spec is. If they say there isn't one, record "no spec available".

### 3. Identify the standards sources

Search the repo for every file that documents how code should be written. When `CODING_STANDARDS.md` or `CONTRIBUTING.md` exists, it must be on the list.

### 4. Select and run the reviewers

Always run **Standards**. Run **Spec** only when a spec is available.

Decide whether to run **States** before dispatch. Inspect the diff from step 1, including the contents of untracked files. Run States, even without a spec, if the change adds or modifies a status or state field, a call to an external system, or a multi-step write. Otherwise skip it. Changing only how a query filters existing state does not qualify.

Call `review_run` directly as a top-level tool, never through Codemode. Run one Review with parallel `mode: "change"` tasks, one per selected axis. Set each task's `id` and `profile` to the exact axis ID: `standards`, `spec` or `states`. If the user or project explicitly selects another profile for an axis, use that profile instead. Report unavailable or invalid selections; never silently substitute a different profile.

Default to the full change: set `target.workingTree.from` to `git merge-base <fixed-point> HEAD`. Keep all applicable axes and criteria even for a narrow follow-up.

For a repeat, compare the last review record with the current base, tip and working tree. Use the previous tip as `from` for a nonempty fix review only when repository and user instructions allow it, every currently applicable axis completed in the previous review (even with findings), the reviewed snapshot exactly matched that commit, it is an ancestor of HEAD, base and requirements are unchanged, and the affected scope is clear. Include staged, unstaged and untracked changes. Otherwise use the full change, including when evidence is incomplete or history was rewritten.

In `sharedContext`, give the actual comparison commands and in-scope commits, relevant prior decisions with rationale, finding dispositions and new evidence, not old reports. Direct reviewers to verify fixes, conflict resolutions and interactions with changed dependencies or a new base even if the topic patch looks identical. Reopen accepted decisions only on new evidence; report new defects regardless.

After verification, keep a compact review record: original base, actual comparison endpoints, any uncommitted snapshot, axes and outcomes, finding dispositions and accepted decisions with reasons. Report what was checked and what was not rechecked.

The Review supplies repository instruction files for changed paths. Add the applicable standards from step 3 to Standards and the spec from step 2 to Spec:

- For repository documents, use `sources` with paths relative to the frozen after state, e.g. `[{"path":"docs/standards.md","section":["Frontend","Tests"]}]`.
- Quote external material (including fetched issue requirements) in the task's `instructions`. Add only change-specific guidance, not a checklist or axis brief.

`review_run` runs in one of two modes:

- **Background (default in TUI and RPC):** the call returns a handle once the Review Target is frozen. End your turn there; do not poll. When the Completion Notice arrives, collect the report with `agent_result` and its `batchId`, run Finding Verification as the report's Post-Review Policy directs, then continue with step 5.
- **Foreground (print and JSON, or `mode: "foreground"`):** the call waits and returns the report directly. Run Finding Verification as its Post-Review Policy directs, then continue with step 5.

### 5. Aggregate

Use `## Standards`, `## Spec` and `## States` headings. Present each report verbatim or lightly cleaned. For a skipped axis, say why it was skipped. Keep skipped and failed reviews distinct from reviews with no findings.

End with one line giving the finding count and worst issue (if any) within each completed axis. Do **not** merge or rerank findings across axes.

## Why separate axes

A change can pass one axis and fail another:

- Code that follows every standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked but breaks the project's conventions → **Spec pass, Standards fail.**
- Code that meets both but leaves a user stranded after a deadline → **States fail.**

Reporting them separately stops one axis from masking the other.
