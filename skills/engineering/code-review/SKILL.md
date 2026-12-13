---
name: code-review
description: Review a diff for repository standards, spec compliance and relevant state transitions. Use for branch, PR or work-in-progress reviews, or when asked to "review since X".
---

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

On top of whatever the repo documents, the Standards axis always carries the **smell baseline** below: a fixed set of Fowler code smells (_Refactoring_, ch.3) that applies even when a repo documents nothing. Two rules bind it:

- **The repo overrides.** A documented repo standard always wins; where it endorses something the baseline would flag, suppress the smell.
- **Always a judgement call.** Each smell is a labelled heuristic ("possible Feature Envy"), never a hard violation. Like any standard here, skip anything tooling already enforces.

Each smell reads *what it is* → *how to fix*; match it against the diff:

- **Mysterious Name**: a function, variable, or type whose name doesn't reveal what it does or holds. → rename it; if no honest name comes, the design's murky.
- **Duplicated Code**: the same logic shape appears in more than one hunk or file in the change. → extract the shared shape, call it from both.
- **Feature Envy**: a method that reaches into another object's data more than its own. → move the method onto the data it envies.
- **Data Clumps**: the same few fields or params keep travelling together (a type wanting to be born). → bundle them into one type, pass that.
- **Primitive Obsession**: a primitive or string standing in for a domain concept that deserves its own type. → give the concept its own small type.
- **Repeated Switches**: the same `switch`/`if`-cascade on the same type recurs across the change. → replace with polymorphism, or one map both sites share.
- **Shotgun Surgery**: one logical change forces scattered edits across many files in the diff. → gather what changes together into one module.
- **Divergent Change**: one file or module is edited for several unrelated reasons. → split so each module changes for one reason.
- **Speculative Generality**: abstraction, parameters, or hooks added for needs the spec doesn't have. → delete it; inline back until a real need shows.
- **Message Chains**: long `a.b().c().d()` navigation the caller shouldn't depend on. → hide the walk behind one method on the first object.
- **Middle Man**: a class or function that mostly just delegates onward. → cut it, call the real target direct.
- **Refused Bequest**: a subclass or implementer that ignores or overrides most of what it inherits. → drop the inheritance, use composition.

### 4. Select and run the reviewers

Always run **Standards**. Run **Spec** only when a spec is available.

Decide whether to run **States** before dispatch. Inspect the diff from step 1, including the contents of untracked files. Run States, even without a spec, if the change adds or modifies a status or state field, a call to an external system, or a multi-step write. Otherwise skip it. Changing only how a query filters existing state does not qualify.

Run the selected reviewers in parallel, one per axis, each in a fresh context.

If `review_run` is unavailable, use foreground sub-agents. Otherwise call `review_run` directly as a top-level tool, never through Codemode: one Review with one `mode: "change"` task per selected axis (`standards`, `spec`, `states`). Pass `git merge-base <fixed-point> HEAD` as `target.workingTree.from`: `review_run` compares two-dot and the working tree target includes staged, unstaged, and untracked files, so this matches the diff from step 1. The Review supplies the repository instruction files for the changed paths.

Use the fields offered by the installed `review_run`:
- When a listed `profile` matches an axis by description, select it on that task. Keep the axis brief and change-specific instructions. Do not copy profile text or assume a profile covers every required source. If an explicitly requested profile is unavailable or fails to resolve, report the error rather than silently dropping it.
- Pass other required repository documents as `sources`, for example `[{"path":"docs/standards.md","section":["Frontend","Tests"]}]`. Use repository-relative paths in the frozen after state. For external material or when the tool lacks `sources`, quote applicable rules in `instructions`.

`review_run` runs in one of two modes:

- **Background (default in TUI and RPC):** the call returns a handle once the Review Target is frozen. End your turn there; do not poll. When the Completion Notice arrives, collect the report with `agent_result` and its `batchId`, run Finding Verification as the report's Post-Review Policy directs, then continue with step 5.
- **Foreground (print and JSON, or `mode: "foreground"`):** the call waits and returns the report directly. Run Finding Verification as its Post-Review Policy directs, then continue with step 5.

Give every selected reviewer both diff commands and the commit list from step 1. With `review_run`, put these in `sharedContext`.

**Standards sub-agent prompt** should include:

- Supply the standards sources from step 3. If this skill is in the reviewed repository and `sources` is available, select its entire `3. Identify the standards sources` section using the real repository path, not a symlink. Otherwise give the absolute path of this loaded `SKILL.md`. Tell the reviewer to read and apply the entire smell baseline in step 3 and explicitly report any access failure (with `review_run`, mark criteria coverage incomplete). If no path is available, include the full baseline verbatim instead. If the reviewer reports that it could not read the baseline, retry only Standards with the full baseline inline.
- The brief: "Report, per file/hunk where relevant, (a) every place the diff violates a documented standard: cite the standard (file + the rule); and (b) any baseline smell you spot: name it and quote the hunk. Distinguish hard violations from judgement calls: documented-standard breaches can be hard, but baseline smells are always judgement calls, and a documented repo standard overrides the baseline. Skip anything tooling enforces."

**Spec sub-agent prompt** should include:

- The path or fetched contents of the spec.
- The brief: "Report: (a) requirements the spec asked for that are missing or partial; (b) behaviour in the diff that wasn't asked for (scope creep); (c) requirements that look implemented but where the implementation looks wrong. Quote the spec line for each finding."

**States sub-agent prompt** should include this brief in full:

1. **States.** Enumerate the states the change introduces or touches, including after deadlines. Each needs a next step or a deliberate end. For persisted state, trace what the previous implementation could have written. Follow at least one transition across the upgrade, including record reuse where applicable. Can different histories lead to the same current record but require different action?
2. **Statements.** Check every message a user or operator sees against every state in which it appears. Is it still true after a retry or restart?
3. **Concurrency.** Trace each decision from the read to the action it guards. Can a concurrent change invalidate that read? Check what the actual transaction isolation, locks or conditional writes guarantee.
4. **Partial failure.** For each pair of consecutive steps, what remains if the second never happens? Who finds out? Can a retry lose or duplicate an effect?
5. **Signals.** Trace return values, statuses and reports to their causes. Can the recipient distinguish causes that require different responses?

For each finding, name the check, cite the code and show a reachable sequence of events and its consequence.

### 5. Aggregate

Use `## Standards`, `## Spec` and `## States` headings. Present each report verbatim or lightly cleaned. For a skipped axis, say why it was skipped. Keep skipped and failed reviews distinct from reviews with no findings.

End with one line giving the finding count and worst issue (if any) within each completed axis. Do **not** merge or rerank findings across axes.

## Why separate axes

A change can pass one axis and fail another:

- Code that follows every standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked but breaks the project's conventions → **Spec pass, Standards fail.**
- Code that meets both but leaves a user stranded after a deadline → **States fail.**

Reporting them separately stops one axis from masking the other.
